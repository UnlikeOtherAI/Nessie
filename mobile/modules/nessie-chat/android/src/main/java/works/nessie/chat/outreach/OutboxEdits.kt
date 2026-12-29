package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/** The fields of a message are scalars. JSONObject order can change after a server round trip. */
internal fun JSONObject.outboxFields(): Map<String, Any> =
    keys().asSequence().filterNot(::isNull).associateWith { get(it) }

/** A prepared message as the server last told it. */
internal data class OutboxSnapshot(
    val revision: Int,
    val message: Map<String, Any>,
    val email: Boolean,
    val endpoint: String,
    val address: String,
    val editable: Boolean = true,
) {
    /** The words as the server keeps them, with what it fills in written out. Two versions of a
     * message are the same message when these are equal, however each of them was typed. */
    fun settled(words: Map<String, Any> = emptyMap()): Map<String, Any> = (message + words).toMutableMap().apply {
        this["body"] = (get("body") as? String).orEmpty().replace("\r\n", "\n")
        if (!email) return@apply
        this["subject"] = (get("subject") as? String).orEmpty().replace(Regex("[\\r\\n]+"), " ").trim {
            // ECMAScript WhiteSpace and LineTerminator, including the byte-order mark.
            it == '\uFEFF' || it in '\u0009'..'\u000D' || it == '\u2028' || it == '\u2029' ||
                Character.getType(it) == Character.SPACE_SEPARATOR.toInt()
        }
        if (get("senderEndpointId") == null) this["senderEndpointId"] = endpoint
        if (get("to") == null) this["to"] = address
        if ((get("cc") as? String).isNullOrEmpty()) remove("cc")
    }

    /** A save raises the revision once, but its answer is read afterwards and can already hold
     * another person's later edit. */
    fun acknowledges(sent: Map<String, Any>, answer: OutboxSnapshot): Boolean =
        answer.revision == revision + 1 && answer.settled() == settled(sent)
}

internal fun JSONObject.outboxSnapshot() = OutboxSnapshot(
    optInt("revision"), obj("message").outboxFields(), text("channel") == "email", text("endpointId"),
    obj("recipient").text("address"), optBoolean("canChange") && text("status") == "to_review",
)

/** What a newer read does to the words on the page. */
internal enum class OutboxRefresh { Keep, Adopt, Conflict }

/** `sent` is a save whose answer never came. It may be what the server holds now. */
internal fun outboxRefresh(
    shown: OutboxSnapshot, latest: OutboxSnapshot, draft: Map<String, Any>, sent: Map<String, Any>?,
): OutboxRefresh {
    val words = latest.settled()
    return when {
        shown.settled(draft) == shown.settled() ->
            if (latest.message == shown.message) OutboxRefresh.Keep else OutboxRefresh.Adopt
        latest.settled(draft) == words -> OutboxRefresh.Keep
        latest.editable && (words == shown.settled() || sent != null && shown.acknowledges(sent, latest)) ->
            OutboxRefresh.Keep
        else -> OutboxRefresh.Conflict
    }
}

private class OutboxWrite(val revision: Int, val words: Map<String, Any>) {
    val key = UUID.randomUUID().toString()
}

/** A message while it is open: what the server holds, what the person typed, and the save between
 * the two. Only in memory for this signed-in generation. */
@Stable
internal class OutboxEdit {
    var item by mutableStateOf(JSONObject())
        private set
    private var shown by mutableStateOf<OutboxSnapshot?>(null)
    var draft by mutableStateOf<Map<String, Any>>(emptyMap())
    /** What this person had typed when someone else changed the message. */
    var conflict by mutableStateOf<Map<String, Any>?>(null)
        private set
    var note by mutableStateOf("")
    /** The caret is in the message. */
    var writing by mutableStateOf(false)
    private var saving by mutableStateOf(false)
    private val turn = Mutex()
    private var pending: OutboxWrite? = null
    private var sitting = UUID.randomUUID().toString()
    private var lastWrite: Long? = null

    val editable get() = shown?.editable == true && conflict == null
    val dirty get() = shown?.let { it.settled(draft) != it.settled() } == true
    val blocksQueue get() = saving || dirty || conflict != null
    val unsaved get() = blocksQueue || note.isNotEmpty()

    fun text(name: String) = draft[name] as? String ?: ""

    fun accept(latest: JSONObject) {
        // A read can overtake the answer to our own save, whose words would then look like another person's.
        if (saving) return
        val next = latest.outboxSnapshot()
        val previous = shown
        if (previous != null && latest.optBoolean("canChange")) {
            if (next.revision < previous.revision) return
            when (outboxRefresh(previous, next, draft, pending?.takeIf { it.revision == previous.revision }?.words)) {
                OutboxRefresh.Keep -> Unit
                OutboxRefresh.Adopt -> draft = next.message
                OutboxRefresh.Conflict -> { conflict = draft; draft = next.message }
            }
        } else {
            draft = next.message
            conflict = null
        }
        item = latest
        shown = next
    }

    fun clear() {
        item = JSONObject()
        shown = null
        draft = emptyMap()
        conflict = null
        note = ""
        pending = null
    }

    fun reapply() {
        draft = conflict ?: return
        discard()
        sitting = UUID.randomUUID().toString()
    }

    fun discard() {
        conflict = null
        pending = null
    }

    /** Saves what is typed now, after any save on its way, and answers with the message on the server. */
    suspend fun flush(session: PageSession, path: String): JSONObject = turn.withLock {
        val saved = shown
        if (saved == null || !dirty || !editable) return item
        val words = draft
        val write = pending?.takeIf { it.revision == saved.revision && it.words == words }
            ?: OutboxWrite(saved.revision, words).also {
                val now = SystemClock.elapsedRealtime()
                // One sitting is one version in the revision history, however often it saves itself.
                val previous = lastWrite
                if (previous != null && now - previous > SITTING_MS) sitting = UUID.randomUUID().toString()
                lastWrite = now
                pending = it
            }
        saving = true
        try {
            val input = clientMarketingBody(
                "expectedRevision" to write.revision, "message" to JSONObject(words),
                "editSession" to sitting, "idempotencyKey" to write.key,
            )
            suspend fun send() = session.exchange(path, "PATCH", input).getJSONObject("data")
            val answer = try { send() } catch (failure: IOException) {
                // An answer that never came is asked for once more, with the same key, before anyone hears of it.
                if (failure is PageFailure && failure.code.startsWith("HTTP_4")) throw failure
                delay(RETRY_MS)
                send()
            }
            check(answer.id == item.id)
            val next = answer.outboxSnapshot()
            // What was typed stays as typed: the space after a word is not taken away under the caret.
            if (!saved.acknowledges(words, next)) {
                if (answer.optBoolean("canChange")) conflict = draft
                draft = next.message
            }
            item = answer
            shown = next
            return answer
        } finally { saving = false }
    }
}

private const val SITTING_MS = 300_000L
private const val RETRY_MS = 2_000L

internal object OutboxEdits {
    private var scope: String? = null
    private val edits = mutableStateMapOf<String, OutboxEdit>()

    @Synchronized fun enter(route: PageRoute) {
        val key = route.preferenceKey(route.generation)
        if (scope != key) edits.clear()
        scope = key
    }

    @Synchronized fun blocksQueue(route: PageRoute, id: String): Boolean =
        route.preferenceKey(route.generation) == scope && edits["$outboxApi/items/$id"]?.blocksQueue == true

    /** The reader still has to fetch the message before it shows what was typed. */
    @Synchronized fun get(route: PageRoute, path: String): OutboxEdit {
        if (route.preferenceKey(route.generation) != scope) return OutboxEdit()
        // Browsing through the queue must not evict an older unsaved edit or its retry key.
        edits.filterValues { !it.unsaved }.keys.forEach { edits.remove(it) }
        return edits.getOrPut(path) { OutboxEdit() }
    }

    @Synchronized fun clear() {
        edits.clear()
        scope = null
    }
}

package works.nessie.chat

import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import java.util.UUID
import org.json.JSONObject

internal data class OutboxWrite(val revision: Int, val content: String, val idempotencyKey: String)

// OutboxMessage contains only scalar fields. JSONObject order can change after a server round trip.
internal fun JSONObject.outboxFields(): Map<String, Any> = keys().asSequence().associateWith { get(it) }

// Mirror the write contract, including the implicit sender for the default endpoint.
internal fun expectedOutboxFields(
    original: Map<String, Any>, submitted: Map<String, Any>, email: Boolean, endpoint: String,
): Map<String, Any> = (original + submitted).toMutableMap().apply {
    this["body"] = (get("body") as? String).orEmpty().replace("\r\n", "\n")
    if (email) {
        this["subject"] = (get("subject") as? String).orEmpty().replace(Regex("[\\r\\n]+"), " ").trim {
            // ECMAScript WhiteSpace and LineTerminator, including the byte-order mark.
            it == '\uFEFF' || it in '\u0009'..'\u000D' || it == '\u2028' || it == '\u2029' ||
                Character.getType(it) == Character.SPACE_SEPARATOR.toInt()
        }
        if (get("senderEndpointId") == endpoint) remove("senderEndpointId")
    }
}

internal fun matchesOutboxWrite(
    base: Int, returned: Int, latest: Int, expected: Map<String, Any>, actual: Map<String, Any>,
): Boolean = returned == base + 1 && latest <= returned && actual == expected

internal enum class OutboxRefresh { Keep, Adopt, Rebase, Conflict }

internal fun outboxRefresh(
    previous: Int, incoming: Int, original: Map<String, Any>, draft: Map<String, Any>,
    server: Map<String, Any>, submitted: Map<String, Any>?,
): OutboxRefresh = when {
    incoming <= previous -> OutboxRefresh.Keep
    server == draft || draft == original -> OutboxRefresh.Adopt
    server == original || server == submitted -> OutboxRefresh.Rebase
    else -> OutboxRefresh.Conflict
}

/** Only in memory for this signed-in generation. The reader still has to
 * fetch an authorized, editable item before looking up the draft. */
internal class OutboxEdit(revision: Int, message: JSONObject) {
    val baseRevision = mutableIntStateOf(revision)
    val original = mutableStateOf(message.outboxFields())
    val draft = mutableStateOf(message)
    val pending = mutableStateOf<OutboxWrite?>(null)
    val note = mutableStateOf("")
    val editSession = UUID.randomUUID().toString()
    val unsaved: Boolean get() = pending.value != null || note.value.isNotEmpty() ||
        draft.value.outboxFields() != original.value
}

internal object OutboxEdits {
    private var scope: String? = null
    private val edits = mutableStateMapOf<String, OutboxEdit>()

    @Synchronized fun enter(route: PageRoute) {
        val key = route.preferenceKey(route.generation)
        if (scope != key) edits.clear()
        scope = key
    }

    @Synchronized fun get(route: PageRoute, path: String, revision: Int, message: JSONObject): OutboxEdit {
        if (route.preferenceKey(route.generation) != scope) return OutboxEdit(revision, message)
        // Browsing through the queue must not evict an older unsaved edit or its retry key.
        edits.filterValues { !it.unsaved }.keys.forEach { edits.remove(it) }
        return edits.getOrPut(path) { OutboxEdit(revision, message) }
    }

    @Synchronized fun editing(route: PageRoute, path: String): Boolean =
        scope == route.preferenceKey(route.generation) && edits[path]?.unsaved == true

    @Synchronized fun forget(route: PageRoute, path: String) {
        if (scope == route.preferenceKey(route.generation)) edits.remove(path)
    }

    @Synchronized fun clear() {
        edits.clear()
        scope = null
    }
}

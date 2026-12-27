package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.*
import org.json.JSONObject

internal fun conversationMerge(vararg groups: List<JSONObject>): List<JSONObject> =
    groups.asSequence().flatten().filter { it.id.isNotEmpty() }.associateBy { it.id }.values
        .sortedWith(compareBy<JSONObject> { it.text("createdAt") }.thenBy { it.id })

internal fun JSONObject.transcriptTime(): String {
    val start = if (text("role") == "assistant") obj("metadata").text("replyStartedAt") else ""
    return start.ifEmpty { text("createdAt") }
}

/** Repeated selections of the same message each own a fresh highlight. */
internal data class TranscriptJump(val id: String, val serial: Int = 0) {
    fun select(next: String) = TranscriptJump(next, serial + 1)
    fun indexIn(rows: List<JSONObject>) = rows.indexOfFirst { it.id == id && it.text("deletedAt").isEmpty() }
}

internal fun JSONObject.sameExchange(other: JSONObject): Boolean =
    text("steeringRequesterUserId").isNotEmpty() && text("steeringRequesterUserId") == other.text("steeringRequesterUserId") &&
        text("agentId") == other.text("agentId") && text("rootMessageId") == other.text("rootMessageId")

internal class ConversationTranscriptState {
    var rows by mutableStateOf(emptyList<JSONObject>())
    var parent by mutableStateOf<JSONObject?>(null)
    var cursor by mutableStateOf("")
    var runs by mutableStateOf(emptyMap<String, JSONObject>())
    /** The agent of a room of this person and that agent only, else empty; set by the page. */
    var soleAgent by mutableStateOf("")
    /** An agent here could pick a message up; set by the page. */
    var responding = false
    /** Set when a message is sent, until something answers. */
    var awaiting by mutableStateOf<LivenessSignature?>(null)
    /**
     * The documents being written into this thread, by session: `title`, `runId` and `state`, empty while it
     * is written and then `saved`, `stopped` or `failed`. An ended one stays listed so it can still be opened.
     */
    var documents by mutableStateOf(emptyMap<String, JSONObject>())
    /** The newest document that started while the conversation was open; it opens by itself once. */
    var announced by mutableStateOf("")
    private val documentRevisions = mutableMapOf<String, Int>()
    /** Counts the edits of one document: each is a move an open reader is taken back to (`useCursorFollow`). */
    private val documentEdits = mutableStateMapOf<String, Int>()
    private val finishedRuns = mutableSetOf<String>()
    private val chunks = mutableMapOf<String, MutableSet<String>>()
    var withdrawn by mutableStateOf(false)
        private set

    private var accessEpoch = 0
    private var documentEpoch = 0
    var reconnect by mutableIntStateOf(0)
        private set

    /** Counts the notices that a computer lease changed, so the composer reads its leases again. */
    var leases by mutableIntStateOf(0)
        private set
    /** What makes an open card read itself again; the card's message does not change when the card does. */
    var cards by mutableStateOf(ChatCardRevisions())
        private set
    /** The same for the room's call and who answered it. */
    var calls by mutableIntStateOf(0)
        private set

    /** Counts the changes of one document, so an open reader knows when to read it again. */
    fun documentRevision(session: String) = documentRevisions[session] ?: 0

    /** How many edits a document has had. */
    fun editCount(session: String) = documentEdits[session] ?: 0

    fun removeDocument(session: String) {
        documents = documents - session
    }

    private fun changeDocument(session: String, change: (JSONObject) -> Unit = {}) {
        documentRevisions[session] = documentRevision(session) + 1
        val held = documents[session] ?: return
        val next = JSONObject(held.toString()).also(change)
        if (next.toString() != held.toString()) documents = documents + (session to next)
    }

    fun disconnected() {
        reconnect++
        runs = emptyMap()
        chunks.clear()
    }

    fun withdraw() {
        accessEpoch++
        rows = emptyList()
        parent = null
        cursor = ""
        runs = emptyMap()
        documents = emptyMap()
        chunks.clear()
        acknowledged = ""
        preserveUnreadMarks = false
        deltaSyncAt = ""
        ready = false
        failed = true
        withdrawn = true
    }

    var seeded = false
    var ready by mutableStateOf(false)
    var failed by mutableStateOf(false)
    var older by mutableStateOf(false)
    var olderFailed by mutableStateOf(false)
    var refresh by mutableIntStateOf(0)
    var fullResync = false
    var deltaSyncAt = ""
    var acknowledged = ""
    var preserveUnreadMarks = false

    fun latestReadable(root: String): JSONObject? {
        val owner = parent
        if (root.isNotEmpty() && (!conversationReplyRoot(root, owner) || owner?.optBoolean("restricted") == true)) {
            return null
        }
        fun readable(row: JSONObject) = !row.optBoolean("requiresConfirmation") && !row.optBoolean("restricted") &&
            row.text("deletedAt").isEmpty() && row.text("role") != "system"
        return rows.lastOrNull(::readable) ?: owner?.takeIf { root.isNotEmpty() && readable(it) }
    }

    fun beginRead(root: String, newest: String): JSONObject {
        val body = JSONObject()
        if (root.isNotEmpty()) body.put("rootMessageId", root).put("lastReadMessageId", newest)
        if (preserveUnreadMarks) body.put("preserveUnreadMarks", true)
        preserveUnreadMarks = true
        return body
    }

    fun isEpochCurrent(admitted: Int): Boolean = accessEpoch == admitted
    var confirmed by mutableStateOf(false)
    fun markDeltaApplied() { withdrawn = false; ready = true; confirmed = true }

    suspend fun read(session: PageSession, route: ConversationRoute, before: String = "") {
        val admitted = accessEpoch
        val base = "${route.threadApi}/messages"
        if (before.isEmpty() && readTranscriptDeltaIfReady(this, session, route, admitted)) return
        val replaceAll = fullResync
        fullResync = false
        val path = conversationQuery(base, "rootMessageId" to route.root, "before" to before)
        val response = if (before.isEmpty()) {
            kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) { session.page(path) }
        } else session.page(path)
        val batch = response.rows("data")
        val nextParent = if (before.isEmpty() && route.root.isNotEmpty()) {
            kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) {
                session.get("$base/${segment(route.root)}").optJSONObject("message")
            }
        } else parent
        if (accessEpoch != admitted) return
        parent = nextParent
        val retained = if (before.isEmpty() && !replaceAll) {
            val start = batch.minWithOrNull(compareBy<JSONObject> { it.text("createdAt") }.thenBy { it.id })
            if (start == null) emptyList() else rows.filter {
                it.text("createdAt") < start.text("createdAt") ||
                    (it.text("createdAt") == start.text("createdAt") && it.id < start.id)
            }
        } else emptyList()
        rows = if (before.isEmpty()) conversationMerge(retained, batch) else conversationMerge(rows, batch)
        if (before.isNotEmpty() || replaceAll || !ready || retained.isEmpty()) {
            val meta = response.obj("meta")
            cursor = if (meta.optBoolean("hasMore")) meta.text("nextCursor").takeUnless { it == before }.orEmpty() else ""
        }
        if (before.isEmpty() && (retained.isEmpty() || deltaSyncAt.isEmpty())) {
            session.syncAt(path)?.takeIf { it.isNotEmpty() }?.let { deltaSyncAt = it }
        }
        withdrawn = false
        ready = true
        confirmed = true
    }

    suspend fun previous(session: PageSession, route: ConversationRoute) {
        if (older || cursor.isEmpty()) return
        older = true
        olderFailed = false
        try { read(session, route, cursor) }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) { if (error.accessLost) withdraw() else olderFailed = true }
        finally { older = false }
    }

    suspend fun bootstrap(session: PageSession, route: ConversationRoute) {
        val admitted = accessEpoch
        val stream = reconnect
        val before = runs.keys
        val active = session.get("${route.threadApi}/thinking").rows("runs")
        if (admitted != accessEpoch || stream != reconnect || withdrawn) return
        // Starts that raced the request win. Within the oldest-first snapshot,
        // let a newer entry replace an earlier one for the same exchange.
        val startedDuringRead = runs.filterKeys { it !in before }
        for (run in active) {
            val id = run.text("runId")
            if (id.isEmpty() || id in finishedRuns) continue
            if (startedDuringRead.any { (key, live) -> key != id && live.sameExchange(run) }) continue
            val current = JSONObject((runs[id] ?: run).toString())
            val seen = chunks.getOrPut(id) { mutableSetOf() }
            val entries = run.rows("entries").filter { it.id.isEmpty() || seen.add(it.id) }
            val earlier = runs[id]?.rows("entries").orEmpty()
            current.put("entries", org.json.JSONArray(earlier + entries))
            startRun(id, current)
        }
        val observed = documentEpoch
        val sessions = session.get("${route.threadApi}/document-streams?active=1").rows("sessions")
        if (admitted != accessEpoch || stream != reconnect || withdrawn || observed != documentEpoch) return
        val writing = sessions.filter { it.text("sessionId").isNotEmpty() }.associate {
            it.text("sessionId") to JSONObject().put("title", it.text("title")).put("runId", it.text("runId"))
        }
        documents = documents.filter { (id, held) -> held.text("state").isNotEmpty() && id !in writing } + writing
    }

    private fun startRun(id: String, data: JSONObject) {
        val replaced = runs.filter { (key, old) -> key != id && data.sameExchange(old) }.keys
        replaced.forEach { chunks.remove(it) }
        runs = (runs - replaced) + (id to data)
    }

    fun receive(event: PageEvent, route: ConversationRoute, channelStream: Boolean) {
        if (withdrawn) return
        val data = runCatching { JSONObject(event.data) }.getOrNull() ?: return
        val name = event.name
        cards = cards.after(name, data.text("cardId"), here = data.text("threadId") == route.thread)
        if (channelStream) {
            if (name == "executor.lease.changed" || name == "realtime.gap") leases++
            if (name == "call.updated" || name == "call.invite.updated" || name == "realtime.gap") calls++
            if (name == "realtime.gap") {
                refresh++
            } else if (name == "thread.read" && (data.text("threadId") == route.thread || data.text("channelId") == route.channel)) {
                refresh++
            } else if (
                (data.text("threadId") == route.thread &&
                    (name.startsWith("message.") || name == "card.updated" || name.startsWith("approval."))) ||
                (name == "message.reaction" && data.text("threadId").isEmpty() &&
                    rows.any { it.id == data.text("messageId") })
            ) {
                refresh++
            }
            return
        }
        if (name.startsWith("stream.document.")) documentEpoch++
        val run = data.text("runId")
        when (name) {
            "stream.start" -> if (run.isNotEmpty()) {
                finishedRuns.remove(run)
                // A restarted run prepares its cards again.
                startRun(run, JSONObject((runs[run] ?: data).toString()).apply { remove("cardPreviews") })
            }
            "stream.delta", "stream.reasoning", "stream.thinking.status", "stream.thinking.message",
            "stream.thinking.tool" -> {
                val previous = runs[run] ?: return
                val chunk = data.id
                if (chunk.isNotEmpty() && !chunks.getOrPut(run) { mutableSetOf() }.add(chunk)) return
                val delta = data.text("content").ifEmpty { data.obj("preview").text("title") }
                val next = JSONObject(previous.toString())
                val preview = data.optJSONObject("preview")
                if (name == "stream.thinking.tool" && preview != null) {
                    next.put("cardPreviews", cardPreviews(previous, data))
                } else if (name == "stream.delta") {
                    if (previous.text("replyStartedAt").isEmpty()) next.put("replyStartedAt", data.text("replyStartedAt"))
                    next.put("content", previous.text("content") + delta)
                } else {
                    val entry = JSONObject().put("id", chunk).put("content", delta).put("kind", name.substringAfterLast('.'))
                    next.put("entries", org.json.JSONArray((previous.rows("entries") + entry).takeLast(200)))
                }
                runs = runs + (run to next)
            }
            "stream.done", "stream.error" -> {
                finishedRuns.add(run)
                if (finishedRuns.size > 200) finishedRuns.remove(finishedRuns.first())
                chunks.remove(run)
                runs = runs - run
                refresh++
            }
            "stream.document.start" -> {
                val id = data.text("sessionId")
                // A restricted frame reaches the whole thread; only the authorised read may list it.
                if (id.isNotEmpty() && !data.optBoolean("restricted") && id !in documents) {
                    documents = documents + (id to
                        JSONObject().put("title", data.text("title")).put("runId", data.text("runId")))
                    announced = id
                }
            }
            "stream.document.meta", "stream.document.target" -> changeDocument(data.text("sessionId")) {
                if (data.text("title").isNotEmpty()) it.put("title", data.text("title"))
            }
            "stream.document.delta" -> changeDocument(data.text("sessionId"))
            "stream.document.edit" -> {
                val session = data.text("sessionId")
                changeDocument(session)
                documentEdits[session] = editCount(session) + 1
            }
            "stream.document.done", "stream.document.error" -> {
                val state = when {
                    name == "stream.document.done" -> "saved"
                    data.text("reason") == "cancelled" -> "stopped"
                    else -> "failed"
                }
                changeDocument(data.text("sessionId")) { it.put("state", state) }
                refresh++
            }
            "realtime.gap" -> { disconnected(); refresh++ }
            else -> if (name.startsWith("message.") || name.startsWith("card.") ||
                name.startsWith("approval.")
            ) refresh++
        }
    }
}

/** The cards a run is preparing, with this event's card replaced. */
private fun cardPreviews(run: JSONObject, event: JSONObject): org.json.JSONArray {
    val card = event.text("cardId")
    val others = run.rows("cardPreviews").filter { it.text("cardId") != card }
    return org.json.JSONArray(if (cardUuid.matches(card)) others + event else others)
}

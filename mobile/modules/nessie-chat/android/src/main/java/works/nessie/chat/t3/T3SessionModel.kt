package works.nessie.chat

import android.content.Context
import android.os.SystemClock
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.util.UUID

private val working = setOf("preparing", "starting", "running", "waiting")
private val omitted = listOf(
    "textOmitted", "outputOmitted", "filesOmitted", "promptOmitted", "resultOmitted", "inputOmitted")
private val asking = setOf("approval_request", "user_input_request", "secret_request")

/**
 * One open T3 session: what the computer said last, what T3's rules make of it, and what the person has chosen.
 * The same thread can be reached from the team list, a computer or a ticket. Its persisted draft and display
 * snapshot follow the computer and thread, never the entry route.
 */
@Stable
internal class T3SessionModel(
    var session: PageSession, val machine: String, val thread: String, val actions: PageActions,
    private val context: Context, internal val scope: CoroutineScope,
) {
    /** The name this screen's rules go by in the app's JavaScript. */
    val screen = "t3-" + UUID.randomUUID()
    val path = "/api/v1/executors/${segment(machine)}/t3-sessions/${segment(thread)}"
    val key = session.cacheScope + "\u001f" + path
    val keeper = T3ScrollKeeper()

    var detail by mutableStateOf<JSONObject?>(null)
        private set
    var loading by mutableStateOf(true)
        private set
    var failed by mutableStateOf(false)
        private set
    var trouble by mutableStateOf<String?>(null)
    var sent by mutableStateOf(emptyList<JSONObject>())
        private set

    /** Drawn by T3's rules. Null until they have answered once. */
    var drawing by mutableStateOf(T3Drawings[key])
    var drawFailed by mutableStateOf(false)

    /** Where the drawn rows begin. It changes with them, so the list can keep its place. */
    var drawnCursor by mutableStateOf("")

    /** Runs and groups of tool calls the person opened. */
    var open by mutableStateOf(emptySet<String>())
        private set

    /** Finished runs whose tool calls are on their way. */
    var loadingRuns by mutableStateOf(emptySet<String>())
        private set

    /** The session's items by their id, which an opened tool call reads. */
    var items by mutableStateOf(emptyMap<String, JSONObject>())

    /** A model chosen here that the session does not have yet. */
    var picked by mutableStateOf<T3Selection?>(null)
    var pickedMode by mutableStateOf("")

    /** Stars pressed here that the computer has not confirmed. */
    var stars by mutableStateOf(emptyMap<String, Boolean>())
    var savingStars by mutableStateOf(emptySet<String>())
    /** Only changes after JavaScript has accepted the new catalogue. */
    var catalogVersion by mutableIntStateOf(0)

    internal var extras = JSONObject()
        private set
    internal var linkTask: kotlinx.coroutines.Job? = null
    internal var accessEpoch = 0
        private set
    internal var drawnDetail = ""
    internal var drawnModels = ""
    internal var redraw = false
    internal var isDrawing = false
    private var last: JSONObject? = null
    private val grace = DevGrace()

    /** The last read missed, and what was read before it still stands. */
    var retries by mutableStateOf(false)
        private set

    val row: JSONObject get() = detail?.obj("session") ?: JSONObject()
    val title: String
        get() = detail?.obj("thread")?.text("title").orEmpty().ifBlank { row.text("title") }
            .ifBlank { session.dev("t3Session.defaultTitle") }
    val subtitle: String
        get() = devDetails(row.text("projectTitle"), detail?.text("machineLabel").orEmpty(), standing)
    val restored: Boolean get() = detail?.optBoolean("restored") != false
    val run: String?
        get() = if (restored) null else detail?.rows("runs")?.lastOrNull { it.text("status") in working }?.id
            ?.takeIf(String::isNotBlank)
    val currentRead: Boolean get() = !failed && !restored && detail?.text("bridgeError").isNullOrBlank()
    val canSend: Boolean get() = currentRead && detail?.optBoolean("canSend") == true
    val bridgeReady: Boolean get() = detail?.optBoolean("bridgeReady") == true
    val busy: Boolean get() = actions.busy != null
    val agent: String get() = detail?.obj("launchingAgent")?.text("name").orEmpty()

    /** The model the session itself runs. */
    val stored: T3Selection?
        get() {
            val selection = detail?.obj("thread")?.obj("modelSelection")
            if (!selection?.text("instanceId").isNullOrEmpty()) return selection?.let(::T3Selection)
            val provider = row.text("provider").ifEmpty { return null }
            return T3Selection(provider, row.text("model"), emptyMap())
        }

    /** The model the next message goes to. */
    val selection: T3Selection? get() = picked ?: stored
    val runtimeMode: String get() = pickedMode.ifEmpty { detail?.obj("thread")?.text("runtimeMode").orEmpty() }

    /** Only what the conversation itself does not say. */
    private val standing: String
        get() = when {
            row.optBoolean("archived") || row.text("section") == "archived" -> session.dev("t3Organize.archived")
            devInstant(row.text("snoozedUntil"))?.isAfter(Instant.now()) == true ->
                session.dev("t3Session.shelves.snoozed")
            row.optBoolean("settled") || row.text("settledAt").isNotEmpty() -> session.dev("t3Organize.settled")
            else -> ""
        }

    /** What an empty conversation says: why the computer cannot be read, else what may be done here. */
    val emptyMessage: String
        get() {
            val name = "machine" to detail?.text("machineLabel").orEmpty()
            val bridge = detail?.text("bridgeError").orEmpty()
            return when {
                failed -> session.dev("native.bridge.failed")
                bridge.isNotBlank() -> session.dev(devBridgeReason(detail?.text("bridgeErrorCode").orEmpty()))
                canSend && agent.isNotEmpty() ->
                    session.dev("t3Session.steering.connectedWithAgent", name, "agent" to agent)
                canSend -> session.dev("t3Session.steering.connected", name)
                bridgeReady -> session.dev("t3Session.ticketPlaceholder")
                else -> session.dev("t3Session.steering.readOnlyInfo", name)
            }
        }

    /** Requests that wait for this person, which T3 puts as cards above the composer. */
    val requests: List<JSONObject>
        get() {
            val pending = detail?.rows("runtimeRequests").orEmpty().filter { it.text("status") == "pending" }
                .map { it.id }.toSet()
            if (pending.isEmpty() || !canSend) return emptyList()
            return items.values.map { it.obj("item") }
                .filter { it.text("type") in asking && t3Request(it) in pending }
        }

    fun take(read: Read<JSONObject>) {
        loading = read.loading
        if (read.accessLost) return withdraw()
        // While it is asked for again, the answer before stands, and so does the word that it is out of reach.
        if (read.loading && (detail != null || read.value == null)) return
        val missed = read.failed || !read.value?.text("bridgeError").isNullOrEmpty()
        if (!missed) grace.end()
        // The turn at work, the questions and what is being typed stay as they are after a miss.
        retries = missed && detail != null && currentRead && grace.covers(SystemClock.elapsedRealtime())
        if (retries) return
        failed = read.failed
        val data = read.value ?: return
        if (data === last) return
        last = data
        if (data.text("environmentId") != detail?.text("environmentId")) {
            resetEnvironment()
            extras = data.obj("expandedItems")
        }
        // A read may race a write to another star. Only retire edits that have their own receipt.
        if (!missed && !read.loading) stars = stars.filterKeys { it in savingStars }
        detail = data
        if (picked == stored) picked = null
        if (pickedMode == data.obj("thread").text("runtimeMode")) pickedMode = ""
        draw()
    }

    private fun resetEnvironment() {
        accessEpoch++
        linkTask?.cancel()
        keeper.release()
        drawing = null
        drawnDetail = ""
        drawnModels = ""
        drawnCursor = ""
        open = emptySet()
        loadingRuns = emptySet()
        items = emptyMap()
        extras = JSONObject()
        sent = emptyList()
        picked = null
        pickedMode = ""
        savingStars = emptySet()
        stars = emptyMap()
        trouble = null
        T3Drawings[key] = null
    }

    private fun withdraw() {
        resetEnvironment()
        DrawingReader.leave(screen)
        detail = null
        last = null
        failed = true
    }

    fun leave() {
        linkTask?.cancel()
        DrawingReader.leave(screen)
        // The rules drop what they hold with the screen, so a return sends everything again.
        drawnDetail = ""
        drawnModels = ""
    }

    private fun lost(failure: PageFailure) {
        withdraw()
        DevSnapshots.withdraw(context, session, path, failure)
        actions.refresh()
    }

    fun earlier() {
        val data = detail ?: return
        val cursor = data.text("historyCursor").ifEmpty { return }
        if (!currentRead) return
        val environment = data.text("environmentId")
        val epoch = accessEpoch
        actions.submit("history", session.dev("log.loadError")) {
            try {
                val updated = DevSnapshots.earlier(context, session, path, cursor, environment)
                if (epoch != accessEpoch) return@submit
                if (updated != null) {
                    last = updated
                    detail = updated
                    draw()
                } else actions.refresh()
            } catch (failure: PageFailure) {
                if (epoch != accessEpoch) return@submit
                if (failure.accessLost) lost(failure)
                throw failure
            }
        }
    }

    /** Opens or closes a finished run or a group of tool calls. A run the computer only summarised loads first. */
    fun toggle(id: String, row: String, loads: List<String> = emptyList()) {
        keeper.hold(row)
        if (id in open) open = open - id else {
            open = open + id
            if (loads.isNotEmpty() && currentRead && id !in loadingRuns) load(loads, id, row)
        }
        draw()
    }

    /** Keeps a row's top where it is while something opens inside it. */
    fun keep(row: String) {
        keeper.hold(row)
        drawing?.let { keeper.show(it.rows) }
    }

    private fun load(summaries: List<String>, run: String, row: String) {
        loadingRuns = loadingRuns + run
        val epoch = accessEpoch
        scope.launch {
            try {
                for (id in summaries) loadSummary(id, row, epoch)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: PageFailure) {
                if (epoch != accessEpoch) return@launch
                open = open - run
                trouble = session.dev("detail.historyFailed")
                draw()
            } finally {
                if (epoch == accessEpoch) loadingRuns = loadingRuns - run
            }
        }
    }

    private suspend fun loadSummary(id: String, fold: String, epoch: Int) {
        // A long run comes in pages.
        repeat(40) {
            if (epoch != accessEpoch) return
            val row = detail?.rows("items")?.firstOrNull { devItemKey(it) == id } ?: return
            val first = row.obj("item").obj("deferredWork").text("cursor")
            val extra = extras.obj(devItemKey(row))
            val cursor = if (first.isNotEmpty() && first == extra.text("initial")) extra.text("next") else first
            if (cursor.isEmpty()) return
            expand(row, cursor)
            if (epoch != accessEpoch) return
            keeper.hold(fold)
            draw()
        }
    }

    private suspend fun expand(row: JSONObject, cursor: String) {
        val environment = detail?.text("environmentId").orEmpty()
        val epoch = accessEpoch
        val result = DevSnapshots.expand(context, session, path, environment, row, cursor)
        if (epoch == accessEpoch) extras = devExpand(extras, row, cursor, result)
    }

    /** What a tool call did. One whose output was left out of the history is read whole first. */
    suspend fun work(row: JSONObject): T3WorkDetail? {
        var item = row.obj("item")
        if (omitted.any { item.optBoolean(it) }) {
            val body = { extras.obj(devItemKey(row)).optJSONObject("body") }
            if (body() == null && currentRead) expand(row, "")
            item = body() ?: item
        }
        return ask("work", mapOf("item" to item)) { (it as? JSONObject)?.let(::T3WorkDetail) }
    }

    fun interrupt() {
        val id = run ?: return
        actions.submit("stop", session.dev("t3Session.errors.interruptFailed")) {
            val result = session.post("$path/interrupt", cardJson("runId" to id))
            if (!result.optBoolean("interrupted")) throw PageFailure("NOT_INTERRUPTED")
            actions.refresh()
        }
    }

    fun respond(body: JSONObject) {
        actions.submit("respond", session.dev("t3Session.requests.failed")) {
            if (!session.post("$path/respond", body).optBoolean("responded")) throw PageFailure("RESPONSE_REFUSED")
            actions.refresh()
        }
    }

    fun sendable(draft: T3Draft): Boolean =
        canSend && !busy && draft.text.isNotBlank() && draft.text.trim().length <= 32_000

    /** A message can wait for the run at work to end instead of steering it. */
    fun canQueue(draft: T3Draft): Boolean = sendable(draft) && run != null && bridgeReady && draft.attempt == null

    private fun message(text: String, queue: Boolean) = cardJson(
        "message" to text, "clientActionId" to UUID.randomUUID().toString(),
    ).apply {
        val target = if (queue || !bridgeReady) null else run
        if (bridgeReady) put("mode", if (queue) "queue" else if (target == null) "start" else "steer")
        target?.let { put("targetRunId", it) }
        val chosen = picked?.takeUnless { it == stored }
        if (chosen != null) {
            put("provider", chosen.instance)
            if (chosen.model.isNotEmpty()) put("model", chosen.model)
        }
        // An older Nessie Computer refuses a message with options, and knows no catalogue.
        if (detail?.isNull("catalog") != false) return@apply
        if (chosen != null && chosen.options.isNotEmpty()) put("options", chosen.optionList)
        if (pickedMode.isNotEmpty()) put("runtimeMode", pickedMode)
    }

    fun send(draft: T3Draft, queue: Boolean = false) {
        if (!sendable(draft) || (queue && !canQueue(draft))) return
        val text = draft.text.trim()
        val payload = draft.attempt ?: message(text, queue)
        val epoch = accessEpoch
        trouble = null
        actions.submit("send", session.dev("t3Session.errors.sendFailed")) {
            draft.submit(payload)
            try {
                val result = session.post("$path/send", payload)
                if (!result.optBoolean("delivered")) throw PageFailure("STEER_NOT_DELIVERED")
                draft.clear()
                if (epoch == accessEpoch) note(payload, result)
            } finally {
                actions.refresh()
            }
        }
    }

    private fun note(payload: JSONObject, result: JSONObject) {
        val note = devDetails(
            if (payload.text("targetRunId").isEmpty()) "" else session.dev("t3Session.steering.steerTag"),
            if (result.optInt("notifiedAgents") < 1 || agent.isEmpty()) ""
            else session.dev("t3Session.steering.notified", "agent" to agent))
        val message = cardJson("id" to "nessie-" + payload.text("clientActionId"), "text" to payload.text("message"),
            "at" to result.text("steeredAt"))
        if (note.isNotEmpty()) message.put("note", note)
        sent = sent + message
        keeper.end()
        draw()
    }
}

internal fun t3Request(item: JSONObject): String = item.text("requestId").ifEmpty { item.id }

/** The last rows of a few sessions, so that going back to one does not start from a spinner. Memory only. */
internal object T3Drawings {
    private val held = LinkedHashMap<String, T3Drawing>()

    @Synchronized operator fun get(key: String): T3Drawing? = held[key]

    @Synchronized operator fun set(key: String, drawing: T3Drawing?) {
        held.remove(key)
        if (drawing != null) held[key] = drawing
        if (held.size > 8) held.remove(held.keys.first())
    }
}

/** What a person is writing, kept on the device until it is delivered. */
@Stable
internal class T3Draft(private val store: ClientDraftStore, saved: JSONObject?) {
    var text by mutableStateOf(saved?.text("message").orEmpty())
        private set

    /** A message whose delivery is not known. Sent again unchanged, it cannot arrive twice. */
    var attempt by mutableStateOf(saved?.takeIf { it.text("clientActionId").isNotEmpty() })
        private set

    fun write(value: String) {
        if (value.trim() != attempt?.text("message")) attempt = null
        text = value
        store.enqueueEdit(attempt ?: if (value.isBlank()) JSONObject() else cardJson("message" to value))
    }

    suspend fun submit(payload: JSONObject) {
        attempt = payload
        store.save(payload)
    }

    suspend fun clear() {
        store.clear()
        text = ""
        attempt = null
    }
}

/**
 * Keeps the place in a list that is drawn from its end. Such a list holds the last row still, so whatever opens would
 * push the pressed row up; this holds the row above it instead.
 */
internal class T3ScrollKeeper {
    val state = LazyListState()
    private var held = ""

    fun hold(row: String) { held = row }

    /** Called with the coming rows, just before they are drawn. */
    fun show(rows: List<T3Row>) {
        val id = held.ifEmpty { return }
        held = ""
        val row = state.layoutInfo.visibleItemsInfo.firstOrNull { it.key == id } ?: return
        val place = rows.indexOfFirst { it.id == id }
        // The end of the list comes first, then the rows from the last to the first.
        if (place >= 0) state.requestScrollToItem(rows.size - place + 1, -(row.offset + row.size))
    }

    /** Nothing came of what was pressed, so nothing is held still for a later change. */
    fun release() {
        held = ""
    }

    fun end() {
        release()
        state.requestScrollToItem(0)
    }
}

/**
 * The catalogue key for why a computer's T3 Code could not be read, from the code the server sends with
 * its English sentence. A code with no words of its own, or no code, says the general one.
 */
internal fun devBridgeReason(code: String) = "native.bridge." + when (code) {
    "bridge_unavailable" -> "unavailable"
    "t3_offline" -> "offline"
    "disabled" -> "disabled"
    "bridge_timeout" -> "timeout"
    "bridge_busy" -> "busy"
    "bridge_disconnected" -> "changed"
    "not_found" -> "missing"
    else -> "failed"
}

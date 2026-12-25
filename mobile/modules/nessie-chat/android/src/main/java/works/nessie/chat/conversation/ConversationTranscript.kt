package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun conversationMerge(vararg groups: List<JSONObject>): List<JSONObject> =
    groups.asSequence().flatten().filter { it.id.isNotEmpty() }.associateBy { it.id }.values
        .sortedWith(compareBy<JSONObject> { it.text("createdAt") }.thenBy { it.id })

internal fun JSONObject.transcriptTime(): String {
    val start = if (text("role") == "assistant") obj("metadata").text("replyStartedAt") else ""
    return start.ifEmpty { text("createdAt") }
}

internal fun JSONObject.sameExchange(other: JSONObject): Boolean =
    text("steeringRequesterUserId").isNotEmpty() && text("steeringRequesterUserId") == other.text("steeringRequesterUserId") &&
        text("agentId") == other.text("agentId") && text("rootMessageId") == other.text("rootMessageId")

internal class ConversationTranscriptState {
    var rows by mutableStateOf(emptyList<JSONObject>())
    var parent by mutableStateOf<JSONObject?>(null)
    var cursor by mutableStateOf("")
    var runs by mutableStateOf(emptyMap<String, JSONObject>())
    var documents by mutableStateOf(emptyMap<String, JSONObject>())
    private val finishedRuns = mutableSetOf<String>()
    private val chunks = mutableMapOf<String, MutableSet<String>>()
    var withdrawn by mutableStateOf(false)
        private set

    private var accessEpoch = 0
    private var documentEpoch = 0
    var reconnect by mutableIntStateOf(0)
        private set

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
        ready = false
        failed = true
        withdrawn = true
    }

    var ready by mutableStateOf(false)
    var failed by mutableStateOf(false)
    var older by mutableStateOf(false)
    var olderFailed by mutableStateOf(false)
    var refresh by mutableIntStateOf(0)
    var fullResync = false
    var deltaSyncAt = ""
    var acknowledged = ""
    var acknowledgedEnabled = true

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
        rows = if (before.isEmpty()) conversationMerge(retained, batch) else conversationMerge(batch, rows)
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
        documents = sessions.filter { it.text("sessionId").isNotEmpty() }.associateBy { it.text("sessionId") }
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
        if (channelStream) {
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
                startRun(run, runs[run] ?: data)
            }
            "stream.delta", "stream.reasoning", "stream.thinking.status", "stream.thinking.tool" -> {
                val previous = runs[run] ?: return
                val chunk = data.id
                if (chunk.isNotEmpty() && !chunks.getOrPut(run) { mutableSetOf() }.add(chunk)) return
                val delta = data.text("content").ifEmpty { data.obj("preview").text("title") }
                val next = JSONObject(previous.toString())
                if (name == "stream.delta") {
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
            "stream.document.start", "stream.document.meta", "stream.document.target" -> {
                val id = data.text("sessionId")
                if (id.isNotEmpty() && data.text("title").isNotEmpty()) documents = documents + (id to data)
            }
            "stream.document.done", "stream.document.error" -> {
                documents = documents - data.text("sessionId")
                refresh++
            }
            "realtime.gap" -> { disconnected(); refresh++ }
            else -> if (name.startsWith("message.") || name.startsWith("card.") ||
                name.startsWith("approval.") || name.startsWith("stream.document.")
            ) refresh++
        }
    }
}

@Composable
internal fun rememberConversationTranscript(
    session: PageSession,
    route: ConversationRoute,
    enabled: Boolean,
    actions: PageActions,
): ConversationTranscriptState {
    val state = remember(session.route.owner, route.thread, route.root) { ConversationTranscriptState() }
    LaunchedEffect(state, session.route.owner, route.thread, route.root) {
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            seedTranscriptFromCache(state, session, route)
        }
    }
    val revision = LocalGrantRevision.current
    val observing = enabled && pageCanAcknowledge()
    // Renewals and navigation cancel the old reader. Notifications within
    // the same grant queue one more read without interrupting a slow response.
    LaunchedEffect(observing, state, revision, actions) {
        if (!observing) return@LaunchedEffect
        snapshotFlow { state.refresh to actions.version }.conflate().collect {
            if (state.ready) delay(160)
            try {
                state.read(session, route)
                if (!state.withdrawn) state.failed = false
            } catch (error: CancellationException) { throw error }
            catch (error: Exception) { if (error.accessLost) state.withdraw() else state.failed = true }
        }
    }
    LaunchedEffect(observing, state, revision, state.withdrawn) {
        if (!observing || state.withdrawn) return@LaunchedEffect
        coroutineScope {
            launch {
                // A reconnect queues at most one follow-up. An older snapshot cannot overwrite a newer event.
                snapshotFlow { state.reconnect }.conflate().collect {
                    try { state.bootstrap(session, route) }
                    catch (error: CancellationException) { throw error }
                    catch (_: Exception) { }
                }
            }
            listOf("${route.threadApi}/stream", "/api/v1/messaging/events/stream").forEachIndexed { index, path ->
                launch {
                    var cursor = ""
                    var backoff = 1000L
                    while (session.active()) {
                        try {
                            session.events(path, cursor).collect { event ->
                                if (event.cursor.isNotEmpty()) cursor = event.cursor
                                if (event.name != "connected") backoff = 1000L
                                state.receive(event, route, index == 1)
                            }
                        } catch (error: CancellationException) { throw error }
                        catch (error: PageFailure) { if (error.code == "HTTP_401") break }
                        catch (_: Exception) { }
                        if (index == 0) state.disconnected()
                        delay(backoff)
                        backoff = (backoff * 2).coerceAtMost(15000L)
                        state.refresh++
                    }
                }
            }
        }
    }
    return state
}

@Composable
internal fun ConversationTranscript(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agents: List<JSONObject>,
    state: ConversationTranscriptState,
    list: LazyListState,
    draft: ConversationDraft,
) {
    val copy = session.copy
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val rows = listOfNotNull(state.parent) + state.rows.sortedBy { it.transcriptTime() }
    val authors = rows.filter { !it.optBoolean("restricted") && it.text("deletedAt").isEmpty() }
    // A message's author snapshot does not include the team-specific guest flag.
    val needsPeople = authors.any {
        it.text("role") == "user" || it.optJSONObject("metadata")?.has("mentions") == true
    }
    val directory = readPage(route.channel to needsPeople, actions.version) {
        if (needsPeople) session.page("/api/v1/identity/users").rows("data") else emptyList()
    }
    val people = authors.asSequence()
        .mapNotNull { it.optJSONObject("author") }.filter { it.id.isNotEmpty() }.associateBy { it.id } + directory.value.orEmpty().associateBy { it.id }
    val latest = state.rows.lastOrNull { !it.optBoolean("requiresConfirmation") }
    val target = session.uri.getQueryParameter("message")
        ?: session.uri.getQueryParameter("messageId") ?: session.route.highlightMessageId
    val unreadCount = channel.optInt("unreadCount")
    var activity by remember(state) { mutableStateOf<String?>(null) }
    var unread by remember(state) { mutableStateOf("") }
    var positioned by remember(state, target) { mutableStateOf(false) }
    var highlighted by remember(state, target) { mutableStateOf("") }
    var missing by remember(state, target) { mutableStateOf(false) }
    var editing by remember(state) { mutableStateOf<JSONObject?>(null) }
    var removing by remember(state) { mutableStateOf<JSONObject?>(null) }
    var reacting by remember(state) { mutableStateOf<JSONObject?>(null) }
    var editText by remember(state) { mutableStateOf("") }
    val newest = latest?.id.orEmpty()
    val pending = draft.attempt?.takeUnless { attempt ->
        attempt.optBoolean("sourcePosted") || state.rows.any { row ->
            conversationSendArrived(attempt.text("clientMessageId"), row.text("clientMessageId"),
                row.text("role"), row.text("userId").ifEmpty { row.obj("author").id }, session.route.user,
                row.optBoolean("restricted") || row.text("deletedAt").isNotEmpty())
        }
    }
    val published = state.rows.filter { it.text("role") == "assistant" && it.obj("metadata").text("replyStartedAt").isNotEmpty() }
        .map { it.obj("metadata").text("postedByRunId") }.toSet()
    val runs = state.runs.filter { (id, run) -> id !in published && run.text("rootMessageId") == route.root }
    val replies = runs.values.filter { it.text("content").isNotEmpty() }.sortedBy { it.text("replyStartedAt") }.groupBy { run ->
        val start = run.text("replyStartedAt")
        if (start.isEmpty()) rows.lastIndex else rows.indexOfLast { it.transcriptTime() <= start }
    }
    val last = rows.lastOrNull()?.id
    LaunchedEffect(state.confirmed, state, target) {
        if (!state.confirmed) return@LaunchedEffect
        if (target.isNotEmpty()) {
            val resolved = try {
                session.get("${route.threadApi}/messages/${segment(target)}").obj("message")
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { JSONObject() }
            val root = resolved.text("rootMessageId")
            if (root.isNotEmpty() && root != route.root && target != route.root) {
                session.open(route.messagePath(target, root))
                return@LaunchedEffect
            }
            var pages = 0
            while (state.parent?.id != target && state.rows.none { it.id == target } &&
                state.cursor.isNotEmpty() && !state.olderFailed && pages++ < 60) {
                state.previous(session, route)
            }
            val index = (listOfNotNull(state.parent) + state.rows.sortedBy { it.transcriptTime() }).indexOfFirst { it.id == target }
            if (index >= 0) {
                list.scrollToItem(index + 1)
                highlighted = target
            } else missing = true
        } else if (rows.isNotEmpty()) {
            if (unreadCount > 0 && route.root.isEmpty()) {
                unread = state.rows[(state.rows.size - unreadCount).coerceAtLeast(0)].id
                val first = rows.indexOfFirst { it.id == unread }
                list.scrollToItem(first + 1)
            } else list.scrollToItem(rows.size + 1)
        }
        positioned = true
        if (highlighted.isNotEmpty()) { delay(5000); highlighted = "" }
    }
    LaunchedEffect(last, pending != null, runs.size) {
        if (positioned && (pending != null || !list.canScrollForward || latest?.text("userId") == session.route.user)) {
            list.scrollToItem(rows.size + runs.size + state.documents.size + if (pending == null) 1 else 2)
        }
    }
    val reading = pageCanAcknowledge() && activity == null && !state.withdrawn && state.confirmed
    LaunchedEffect(reading, newest, positioned, state.acknowledgedEnabled, LocalGrantRevision.current) {
        if (!reading || !positioned || !state.acknowledgedEnabled || newest.isEmpty() || state.acknowledged == newest ||
            !channel.optBoolean("viewerIsMember", true)) return@LaunchedEffect
        val body = JSONObject()
        if (route.root.isNotEmpty()) body.put("rootMessageId", route.root).put("lastReadMessageId", newest)
        try {
            session.post("${route.threadApi}/read", body)
            state.acknowledged = newest
        } catch (error: CancellationException) { throw error }
        catch (_: Exception) { }
    }
    if (!state.ready && !state.failed) NessieSpinner(label = copy("Loading…"))
    if (state.withdrawn) {
        NessieErrorState(copy("Conversation unavailable"), onRetry = { state.refresh++ })
        return
    }
    if (state.failed) NessieErrorState(copy("Could not load this message."), onRetry = { state.refresh++ })
    if (missing) NessieErrorState(copy("This message is no longer available to you."))
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    LazyColumn(state = list, modifier = Modifier.fillMaxSize()) {
        item("earlier") {
            NessieLoadMore(
                when {
                    state.older -> NessiePagingState.Loading
                    state.cursor.isNotEmpty() -> NessiePagingState.More
                    else -> NessiePagingState.Finished
                },
                { scope.launch { state.previous(session, route) } },
                title = copy("Earlier messages"),
            )
            if (state.olderFailed) NessieErrorState(copy("Could not load this message."))
            replies[-1]?.forEach { ConversationReply(session, channel, it, agents) }
        }
        itemsIndexed(rows, key = { _, message -> "message:${message.id}" }) { index, message ->
            val zone = java.util.TimeZone.getDefault()
            fun day(row: JSONObject?) = row?.transcriptTime()?.let(::parseTime)?.let {
                transcriptDay(it, copy.locale, zone)
            }
            val date = day(message)
            if (date != null && date != day(rows.getOrNull(index - 1))) NessieTranscriptDivider(date)
            if (unread == message.id) NessieTranscriptDivider(copy("New messages"), mark = NessieTranscriptMark.Unread)
            val path = "${route.threadApi}/messages/${segment(message.id)}"
            val mutate = { method: String, endpoint: String, body: JSONObject? ->
                actions.submit(message.id, copy("Try again")) {
                    session.exchange(path + endpoint, method, body)
                    state.refresh++
                }
            }
            ConversationMessage(
                session, route, channel, agents, people, message, highlighted == message.id, { state.refresh++ },
                onReact = { mutate("POST", "/reactions", JSONObject().put("emoji", it)) },
                onChooseReaction = { reacting = message },
                onCopy = { text ->
                    (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                        .setPrimaryClip(ClipData.newPlainText(copy("Messages"), text))
                },
                onEdit = { editText = message.text("content"); editing = message },
                onDelete = { removing = message },
                onThoughts = { activity = it },
                onUnread = {
                    actions.submit(message.id, copy("Try again")) {
                        session.post("${route.threadApi}/read", JSONObject()
                            .put("rootMessageId", message.text("rootMessageId").ifEmpty { message.id })
                            .put("lastReadMessageId", message.id).put("unread", true))
                        state.acknowledgedEnabled = false
                        unread = message.id
                    }
                },
            )
            replies[index]?.forEach { ConversationReply(session, channel, it, agents) }
        }
        pending?.let { attempt ->
            item("pending") {
                val side = transcriptSide(channel, isMine = true)
                NessieMessageRow(copy("You"), "", { NessieAvatar(copy("You")) }, side = side,
                    state = if (draft.sending) NessieMessageState.Sending
                    else NessieMessageState.Failed(copy("conversation.couldNotSendMessage"))) {
                    TranscriptBubble(side) { TranscriptText(session, attempt.text("content")) }
                }
            }
        }
        runs.forEach { (id, data) ->
            item("run:$id") { ConversationRun(session, channel, data, agents, actions) { activity = id } }
        }
        state.documents.forEach { (id, document) ->
            item("document:$id") { NessieListRow(document.text("title"), subtitle = copy("Thinking…")) }
        }
        item("end") { Spacer(Modifier.height(NessieSpace.s8)) }
    }
    activity?.let { id -> ConversationActivity(session, route, id, runs[id]) { activity = null } }
    if (!channel.optBoolean("viewerCanPost", true)) return
    editing?.let { message ->
        NessieSheet(copy("Edit message"), true, { editing = null },
            confirm = NessieSheetAction(copy("Save"), enabled = editText.isNotBlank(), isLoading = actions.busy != null) {
                actions.submit(message.id, copy("Try again")) {
                    session.exchange("${route.threadApi}/messages/${segment(message.id)}", "PATCH",
                        JSONObject().put("content", editText))
                    editing = null
                    state.refresh++
                }
            }) { NessieTextField(editText, { editText = it }, copy("Message")) }
    }
    removing?.let { message ->
        NessieConfirm(true, copy("Delete message?"), copy("Delete"), copy("Cancel"),
            onConfirm = {
                actions.submit(message.id, copy("Try again")) {
                    session.exchange("${route.threadApi}/messages/${segment(message.id)}", "DELETE")
                    removing = null
                    state.refresh++
                }
            }, onDismiss = { removing = null },
            message = if (conversationTicketCanDelete(channel, message)) copy("conversation.deleteTicketCard") else null)
    }
    reacting?.let { message ->
        ConversationEmojiPicker(copy, actions.busy != null, { reacting = null }, reaction = true) { emoji ->
            actions.submit(message.id, copy("Try again")) {
                session.post("${route.threadApi}/messages/${segment(message.id)}/reactions",
                    JSONObject().put("emoji", emoji))
                reacting = null
                state.refresh++
            }
        }
    }
}

package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun rememberConversationTranscript(
    session: PageSession,
    route: ConversationRoute,
    enabled: Boolean,
    actions: PageActions,
): ConversationTranscriptState {
    val state = remember(session.route.generation, route.channel, route.thread, route.root) {
        ConversationTranscriptState().also {
            if (enabled) transcriptSeed(session, route, memoryOnly = true)?.applyTo(it)
        }
    }
    val revision = LocalGrantRevision.current
    val observing = enabled && pageCanAcknowledge()
    // Renewals and navigation cancel the old reader. Notifications within
    // the same grant queue one more read without interrupting a slow response.
    LaunchedEffect(observing, state, session, revision, actions) {
        if (!observing) return@LaunchedEffect
        if (!state.ready && !state.withdrawn) {
            withContext(Dispatchers.IO) { transcriptSeed(session, route, memoryOnly = false) }?.applyTo(state)
        }
        snapshotFlow { state.refresh to actions.version }.conflate().collect {
            if (state.ready) delay(160)
            try {
                state.read(session, route)
                if (!state.withdrawn) state.failed = false
            } catch (error: CancellationException) { throw error }
            catch (error: Exception) { if (error.accessLost) state.withdraw() else state.failed = true }
        }
    }
    LaunchedEffect(observing, state, session, revision, state.withdrawn) {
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
    /** What stands where no message has been written yet. */
    empty: (@Composable () -> Unit)? = null,
    /** A family team, which calls its assistant Nessie. */
    family: Boolean = false,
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
    // Statuses are the person's own words; a failed read leaves the names bare.
    val statuses = readPage(Triple(session.route.owner, "presence", state.rows.lastOrNull()?.id), 0) {
        session.get("/api/v1/identity/presence").rows("users")
    }.value.orEmpty().associate { it.text("userId") to it.text("statusEmoji") }
    val latest = state.latestReadable(route.root)
    val target = session.uri.getQueryParameter("message")
        ?: session.uri.getQueryParameter("messageId") ?: session.route.highlightMessageId
    val unreadCount = channel.optInt("unreadCount")
    var activity by remember(state) { mutableStateOf<String?>(null) }
    var written by remember(state) { mutableStateOf("") }
    var viewport by remember(state) { mutableStateOf<Rect?>(null) }
    var unread by remember(state) { mutableStateOf("") }
    var positioned by remember(state, target) { mutableStateOf(false) }
    var highlighted by remember(state, target) { mutableStateOf("") }
    var foldedDays by remember(state) { mutableStateOf(emptySet<String>()) }
    var selection by remember(state, target) { mutableStateOf(TranscriptJump(target)) }
    // A reply's link to an earlier message scrolls to it when it is loaded here.
    val jump by rememberUpdatedState<(String) -> Boolean> { id ->
        val loaded = rows.any { it.id == id }
        if (loaded) selection = selection.select(id)
        loaded
    }
    var missing by remember(state, target) { mutableStateOf(false) }
    val changes = remember(state) { ConversationMessageChanges() }
    var editing by changes::editing
    var removing by changes::removing
    var reacting by changes::reacting
    var editText by changes::editText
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
    // The route and an in-message reference share a single cancellable
    // scroll. A late lookup must not redirect a newer selection.
    val request = selection
    LaunchedEffect(state.confirmed, state, request) {
        if (!state.confirmed) return@LaunchedEffect
        highlighted = ""
        missing = false
        val id = request.id
        if (id.isNotEmpty()) {
            if (state.parent?.id != id && state.rows.none { it.id == id }) {
                val resolved = try {
                    session.get("${route.threadApi}/messages/${segment(id)}").obj("message")
                } catch (error: CancellationException) { throw error }
                catch (_: Exception) { JSONObject() }
                ensureActive()
                if (request != selection) return@LaunchedEffect
                val root = resolved.text("rootMessageId")
                if (root.isNotEmpty() && root != route.root && id != route.root) {
                    session.open(route.messagePath(id, root))
                    return@LaunchedEffect
                }
            }
            var pages = 0
            while (state.parent?.id != id && state.rows.none { it.id == id } &&
                state.cursor.isNotEmpty() && !state.olderFailed && pages++ < 60) {
                if (state.older) snapshotFlow { state.older }.first { !it } else state.previous(session, route)
                ensureActive()
                if (request != selection) return@LaunchedEffect
            }
            val index = request.indexIn(listOfNotNull(state.parent) + state.rows.sortedBy { it.transcriptTime() })
            if (index >= 0) {
                foldedDays = emptySet()
                if (request.serial == 0) list.scrollToItem(index + 1) else list.animateScrollToItem(index + 1)
                highlighted = id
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
    LaunchedEffect(reading, newest, positioned, LocalGrantRevision.current) {
        if (!reading || !positioned || newest.isEmpty() || state.acknowledged == newest ||
            !channel.optBoolean("viewerIsMember", true)) return@LaunchedEffect
        try {
            session.post("${route.threadApi}/read", state.beginRead(route.root, newest))
            state.acknowledged = newest
        } catch (error: CancellationException) { throw error }
        catch (_: Exception) { }
    }
    val entrance = remember(state) { Animatable(if (state.ready) 1f else 0f) }
    LaunchedEffect(state, state.ready) {
        if (state.ready && !state.seeded) entrance.animateTo(1f, tween(200))
    }
    if (!state.ready && !state.failed) NessieSpinner(label = copy("Loading…"))
    if (state.withdrawn) {
        NessieErrorState(copy("Conversation unavailable"), onRetry = { state.refresh++ })
        return
    }
    if (state.failed) NessieErrorState(copy("Could not load messages."), onRetry = { state.refresh++ })
    if (missing) NessieErrorState(copy("This message is no longer available to you."))
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val reach = steeringReach(state.runs.values, route.root, state.soleAgent, session.route.user)
    CompositionLocalProvider(
        LocalTranscriptViewport provides viewport, LocalChatCardRevisions provides state.cards,
        LocalEarlierMessage provides earlierMessages(session, rows, agents),
    ) {
    LazyColumn(
        state = list,
        modifier = Modifier.fillMaxSize().clipToBounds().graphicsLayer {
            val progress = if (state.seeded) 1f else entrance.value
            translationY = (progress - 1f) * NessieSpace.s16.toPx()
            alpha = progress
        }.onGloballyPositioned { viewport = it.boundsInWindow() },
    ) {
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
            if (state.ready && rows.isEmpty() && route.root.isEmpty()) {
                if (empty != null) empty()
                else if (channel.text("type") == "standard" && route.thread == channel.text("defaultThreadId") &&
                    unreadCount > 0
                ) NessieEmptyState(copy("message.unreadInConversations")) {
                    NessieButton(copy("inbox.unreadMessages"), {
                        session.open("/unread-messages?channelId=${segment(route.channel)}")
                    }, size = NessieButtonSize.Compact)
                } else if (runs.isEmpty() && state.documents.isEmpty() && pending == null) {
                    NessieEmptyState(copy("No messages yet"))
                }
            }
            replies[-1]?.forEach { ConversationReply(session, channel, it, agents) }
        }
        itemsIndexed(rows, key = { _, message -> "message:${message.id}" }) { index, message ->
            val zone = java.util.TimeZone.getDefault()
            fun day(row: JSONObject?) = row?.transcriptTime()?.let(::parseTime)?.let {
                transcriptDay(it, copy.locale, zone)
            }
            val date = day(message)
            val folded = date != null && date in foldedDays
            if (date != null && date != day(rows.getOrNull(index - 1))) {
                NessieTranscriptDivider(
                    "$date ${if (folded) "▸" else "▾"}",
                    Modifier.clickable { foldedDays = if (folded) foldedDays - date else foldedDays + date },
                )
            }
            if (folded) {
                replies[index]?.forEach { ConversationReply(session, channel, it, agents) }
                return@itemsIndexed
            }
            if (unread == message.id) NessieTranscriptDivider(copy("New messages"), mark = NessieTranscriptMark.Unread)
            val path = "${route.threadApi}/messages/${segment(message.id)}"
            val mutate = { method: String, endpoint: String, body: JSONObject? ->
                actions.submit(message.id, copy("Try again")) {
                    session.exchange(path + endpoint, method, body)
                    state.refresh++
                }
            }
            val earlier = message.obj("metadata").obj("messageRef").text("messageId")
            val row = if (earlier.isEmpty()) session else remember(session, earlier) {
                session.intercepting { path ->
                    path.endsWith("/replies/$earlier") && jump(earlier)
                }
            }
            ConversationMessage(
                row, route, channel, agents, people, message, highlighted == message.id, { state.refresh++ },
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
                        state.preserveUnreadMarks = true
                        unread = message.id
                    }
                },
                family = family,
                older = message.id != rows.lastOrNull()?.id,
                status = statuses[message.text("userId")].orEmpty(),
            )
            replies[index]?.forEach { ConversationReply(session, channel, it, agents) }
            if (message.id == rows.lastOrNull { it.text("deletedAt").isEmpty() }?.id)
                steeringLine(session, agents, reach, message)?.let { PageNote(it) }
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
        item("awaiting") { ConversationAwaitingReply(session, state, runs.isNotEmpty()) }
        runs.forEach { (id, data) ->
            item("run:$id") { ConversationRun(session, channel, data, agents, actions) { activity = id } }
        }
        state.documents.forEach { (id, document) ->
            item("document:$id") { ConversationDocumentRow(session, document) { written = id } }
        }
        item("end") { Spacer(Modifier.height(NessieSpace.s8)) }
    }
    }
    LaunchedEffect(state.announced) {
        if (state.announced.isNotEmpty() && written.isEmpty() && activity == null) written = state.announced
    }
    if (written.isNotEmpty()) {
        ConversationDocumentSheet(session, route, state, written) { written = "" }
    }
    activity?.let { id -> ConversationActivity(session, route, id, runs[id], agents, people) { activity = null } }
    ConversationMessageSheets(session, route, channel, state, actions, changes)
}

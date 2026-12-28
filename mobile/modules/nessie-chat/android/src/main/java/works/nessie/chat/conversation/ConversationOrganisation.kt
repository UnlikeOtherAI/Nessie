package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun conversationTitle(copy: PageCopy, record: JSONObject): String {
    val source = record.obj("source").text("kind")
    return when {
        record.text("titleFrom") == "sourceLabel" -> conversationSourceTitle(copy, source, record.text("title"))
        record.optBoolean("titleIsDefault") -> copy("New conversation")
        else -> record.text("title")
    }
}

internal fun conversationSourceTitle(copy: PageCopy, kind: String, fallback: String = ""): String =
    when (kind) {
        "schedule", "event", "project", "workflow", "crm_watches", "newsletter_subscribers", "manual" ->
            copy("conversation.source.$kind")
        else -> fallback
    }

internal fun conversationSourceIcon(kind: String) = when (kind) {
    "schedule" -> NessieIconName.CalendarClock
    "event" -> NessieIconName.Zap
    "project" -> NessieIconName.Checklist
    "workflow" -> NessieIconName.Automations
    "crm_watches" -> NessieIconName.Eye
    "newsletter_subscribers" -> NessieIconName.Newsletter
    "manual" -> NessieIconName.Play
    else -> null
}

@Composable
internal fun conversationOrganisationRevision(session: PageSession, channel: String, enabled: Boolean): Int {
    var revision by remember(session.route.owner, channel) { mutableIntStateOf(0) }
    LaunchedEffect(session.route.owner, channel, LocalGrantRevision.current, enabled) {
        if (!enabled) return@LaunchedEffect
        var cursor = ""
        while (session.active()) {
            try {
                session.events("/api/v1/messaging/events/stream", cursor).collect { event ->
                    if (event.cursor.isNotEmpty()) cursor = event.cursor
                    if (event.name == "realtime.gap") revision++
                    if (event.name == "conversation.updated") {
                        val update = runCatching { JSONObject(event.data) }.getOrNull()
                        if (update?.text("channelId") == channel) revision++
                    }
                    // The header reads the room's call again when any call changes.
                    if (event.name == "call.updated" || event.name == "call.invite.updated") revision++
                }
            } catch (error: CancellationException) { throw error }
            catch (error: PageFailure) { if (error.code == "HTTP_401") break }
            catch (_: Exception) { }
            delay(1500)
            revision++
        }
    }
    return revision
}

@Composable
internal fun ConversationLocked(session: PageSession, route: ConversationRoute, channel: JSONObject, actions: PageActions) {
    val copy = session.copy
    val status = channel.text("accessRequestState")
    NessieEmptyState(channel.conversationLabel(), message = channel.text("description"))
    when (status) {
        "available" -> NessieButton(copy("conversation.requestAccess"), {
            actions.submit("request-access", copy("Try again")) {
                session.exchange("${route.channelApi}/access-requests", "POST", JSONObject())
                actions.refresh()
            }
        }, enabled = actions.busy == null)
        "pending" -> NessieText(copy("conversation.accessRequested"))
    }
}

@Composable
internal fun ConversationTicketThreads(
    session: PageSession, route: ConversationRoute, agent: String, project: String, revision: Int,
) {
    ConversationSummaryList(session, route, agent, revision, "conversation.tickets",
        filters = listOf("work" to "ticket", "projectId" to project), emptyKey = "No conversations yet")
}

/** The room a conversation lives in, in the words the reader already uses for it. */
internal fun conversationRoomLabel(copy: PageCopy, channel: JSONObject): String = when {
    channel.text("systemChannelType") == "personal_assistant" -> copy("Personal Assistant")
    channel.text("type") == "dm" -> channel.text("label").ifEmpty { copy("Direct message") }
    channel.text("label").isEmpty() -> ""
    else -> "#" + channel.text("label")
}

internal enum class ConversationResults { Pending, Empty, Items }

/** The first page is polled separately. After a refusal, even that snapshot
 * must stay hidden until the server supplies a new one. */
internal data class ConversationTail(
    val extra: List<JSONObject> = emptyList(),
    val next: String? = null,
    val failedCursor: String? = null,
    val refused: JSONObject? = null,
) {
    fun denies(first: JSONObject?) = refused != null && refused === first
    fun afterFailure(error: Exception, first: JSONObject?, cursor: String) =
        if (error.accessLost) ConversationTail(refused = first) else copy(failedCursor = cursor, refused = null)

    fun append(page: JSONObject) = ConversationTail(extra + page.rows("data"), conversationNext(page))
}

/** An exchange page may have no visible rows and still lead to an older page. */
internal fun conversationResults(
    hasRows: Boolean, waiting: Boolean, cursor: String, olderExchanges: Boolean,
): ConversationResults = when {
    hasRows -> ConversationResults.Items
    waiting || cursor.isNotEmpty() || olderExchanges -> ConversationResults.Pending
    else -> ConversationResults.Empty
}

@Composable
internal fun ConversationSummaryList(
    session: PageSession,
    route: ConversationRoute,
    agent: String,
    revision: Int,
    title: String,
    filters: List<Pair<String, String>>,
    /** A workspace fold: closed until opened, or until the conversation on screen is in it. */
    fold: Boolean = false,
    display: Int = 15,
    emptyKey: String? = null,
    search: String = "",
    allowMarkRead: Boolean = false,
    /** Exchanges with other agents, drawn among these rows by when each last spoke. */
    exchanges: ConversationExchangeRows? = null,
): ConversationResults {
    val actions = rememberActions()
    val copy = session.copy
    // The whole records: the summaries leave out what was said last and how the last run stands.
    val base = "/api/v1/agents/${segment(agent)}/conversations"
    // One history reaches the agent's other rooms; each row from elsewhere names its room.
    val args = filters + listOf("limit" to "15", "q" to search)
    val path = conversationQuery(base, *args.toTypedArray())
    var shown by remember(path) { mutableIntStateOf(display) }
    // An open list asks again: closely only while a listed row is running.
    var tick by remember(path) { mutableIntStateOf(0) }
    var running by remember(path) { mutableStateOf(false) }
    val presented = LocalPagePresented.current
    LaunchedEffect(path, running, presented) {
        while (presented) {
            delay(if (running) 5_000L else 20_000L)
            tick++
        }
    }
    val read = readPageWithPolicy(path, revision + actions.version + tick, clearOnAccessLoss = true) {
        session.page(path)
    }
    val first by rememberUpdatedState(read.value)
    val paging = key(path, revision, LocalGrantRevision.current, read.accessLost) { rememberActions() }
    var tail by remember(path, revision, LocalGrantRevision.current, read.accessLost) {
        mutableStateOf(ConversationTail())
    }
    val refused = tail.denies(first)
    val rows = if (refused) emptyList() else (first?.rows("data").orEmpty() + tail.extra).distinctBy { it.id }
    val mixed = exchanges?.rows.orEmpty()
    SideEffect { running = rows.any { it.optJSONObject("activeRun") != null } }
    var opened by remember(path) { mutableStateOf<Boolean?>(null) }
    // A search opens every fold: a match nobody can see is not a match.
    val open = !fold || (opened ?: (search.isNotEmpty() || rows.any { it.id == route.thread }))
    val cursor = if (refused) "" else tail.next ?: conversationNext(first)
    val state = conversationResults(
        hasRows = rows.isNotEmpty() || mixed.isNotEmpty(),
        waiting = refused || read.failed || read.initialLoading || read.value?.optJSONArray("data") == null ||
            exchanges?.loading == true || exchanges?.failed == true,
        cursor = cursor, olderExchanges = exchanges?.hasMore == true,
    )
    if (emptyKey == null && state == ConversationResults.Empty) return state
    NessieSection(title = if (fold) null else copy(title)) {
        // Counted over the rows loaded so far: more may sit behind "Show more".
        if (fold) NessieSectionHeader(copy(title), isExpanded = open, onToggle = { opened = it }) {
            val count = if (cursor.isEmpty()) "${rows.size}" else "${rows.size}+"
            val spoken = if (cursor.isEmpty()) count else copy("conversation.loadedSoFar", rows.size)
            NessieText(count, Modifier.semantics { contentDescription = spoken },
                role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle, tabularNumbers = true)
        }
        if (!open) return@NessieSection
        ConversationReadStatus(session, read, actions)
        if (refused && !read.failed) NessieErrorState(copy("Couldn’t load these conversations."),
            layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (state == ConversationResults.Empty && emptyKey != null) {
            NessieEmptyState(copy(emptyKey))
        }
        val listed = (rows.take(shown).map { it to false } + mixed.map { it to true }).sortedWith(
            compareByDescending<Pair<JSONObject, Boolean>> { it.first.text("lastActivityAt") }.thenBy { it.first.id })
        listed.forEach { (row, exchange) ->
            if (exchange) {
                exchanges?.Row(row)
                return@forEach
            }
            val destination = row.obj("channel").id.ifEmpty { route.channel }
            val label = conversationTitle(copy, row).ifEmpty { copy("Conversation") }
            val kind = row.obj("source").text("kind")
            val source = conversationSourceTitle(copy, kind)
            val icon = conversationSourceIcon(kind)
            val unread = row.optInt("unreadCount").coerceAtLeast(0)
            val progress = row.obj("activeRun").text("progressLine")
            val preview = progress.ifEmpty { copy.lastMessageLine(row) }
            val room = if (destination == route.channel) "" else conversationRoomLabel(copy, row.obj("channel"))
            val time = listOf(room, copy.date(row.text("lastActivityAt"))).filter { it.isNotEmpty() }
                .joinToString(" · ")
            val content: @Composable () -> Unit = {
                NessieConversationRow(label, preview = preview.ifBlank { copy("No messages yet") },
                    time = time.ifEmpty { null },
                    sourceIcon = icon, sourceLabel = source.takeIf { icon != null && it.isNotBlank() },
                    isSelected = route.thread == row.id, unreadCount = unread,
                    unreadLabel = if (unread > 0) copy("%lld unread", unread) else null,
                    runningLabel = if (row.optJSONObject("activeRun") != null) copy("Running") else null,
                    failedLabel = if (row.text("lastRunOutcome") == "failed") copy("Failed") else null) {
                    if (segment(row.id).isNotEmpty() && segment(destination).isNotEmpty()) {
                        session.open(route.copy(channel = destination, thread = row.id).threadPath)
                    }
                }
            }
            if (allowMarkRead && unread > 0 && actions.busy == null) {
                NessieSwipeRow(leading = emptyList(), trailing = listOf(
                    NessieSwipeAction(copy("Mark all as read"), NessieIconName.Mail) {
                        actions.submit("read", copy("Try again")) {
                            session.post("/api/v1/messaging/channels/unread/read", JSONObject()
                                .put("channelIds", JSONArray().put(destination)).put("threadId", row.id))
                            actions.refresh()
                        }
                    },
                ), content = content)
            } else content()
        }
        if (exchanges?.failed == true) NessieErrorState(copy("Couldn’t load these conversations."),
            layout = NessieStateLayout.Inline, onRetry = exchanges::again)
        val nextExchanges = exchanges?.takeIf { it.hasMore && !it.failed }
        if (shown < rows.size || cursor.isNotEmpty() || nextExchanges != null) {
            val retryOlder = tail.failedCursor == cursor
            val status = when {
                paging.busy != null || nextExchanges?.loading == true -> NessiePagingState.Loading
                retryOlder -> NessiePagingState.Failed(copy("Couldn’t load these conversations."))
                else -> NessiePagingState.More
            }
            NessieLoadMore(status, {
                if (!retryOlder) nextExchanges?.more()
                if (!retryOlder && shown < rows.size) shown += display
                else if (cursor.isNotEmpty()) paging.submitRecovering("more", { error ->
                    tail = tail.afterFailure(error, first, cursor)
                    copy("Couldn’t load these conversations.")
                }) {
                    val page = session.page(conversationQuery(base, *(args + ("cursor" to cursor)).toTypedArray()))
                    tail = tail.append(page)
                    shown += display
                }
            }, title = copy("conversation.showMore"))
        }
    }
    return state
}

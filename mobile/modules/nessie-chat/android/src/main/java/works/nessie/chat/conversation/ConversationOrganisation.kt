package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import org.json.JSONObject
import java.util.UUID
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

internal class ConversationMove(val offered: Boolean, val busy: Boolean, val failed: Boolean, val send: () -> Unit)

@Composable
internal fun rememberConversationMove(
    session: PageSession, route: ConversationRoute, record: JSONObject?, channel: JSONObject?, agent: JSONObject?,
): ConversationMove? {
    val actions = rememberActions()
    var id by remember(session.route.owner, route.thread) { mutableStateOf("") }
    val eligible = channel != null && channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") &&
        agent != null && record != null && record.text("agentId") == agent.id && !record.optBoolean("isGeneral") && record.optJSONObject("source") != null
    if (!eligible && id.isEmpty()) return null
    return ConversationMove(eligible, actions.busy != null, actions.error != null) {
        actions.submit("move", session.copy("Try again")) {
            if (id.isEmpty()) id = UUID.randomUUID().toString()
            val result = try {
                session.post("/api/v1/agents/threads/${segment(route.thread)}/move-updates",
                    JSONObject().put("to", "new").put("clientRequestId", id))
            } catch (error: PageFailure) {
                if (error.code in setOf("HTTP_404", "HTTP_409", "HTTP_422")) id = ""
                throw error
            }
            val thread = result.text("threadId")
            val channelId = result.text("channelId")
            if (segment(thread).isEmpty() || channelId != route.channel) throw PageFailure("CONVERSATION_UNAVAILABLE")
            if (result.rows("keptBehind").isEmpty()) {
                id = ""
                session.open(route.copy(thread = thread).threadPath)
            } else {
                id = ""
                session.open(conversationQuery(route.copy(thread = thread).threadPath,
                    "updatesKept" to result.rows("keptBehind").size.toString()))
            }
        }
    }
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
        filters = listOf("work" to "ticket", "projectId" to project), restrictToRoom = false)
}

@Composable
internal fun ConversationSummaryList(
    session: PageSession,
    route: ConversationRoute,
    agent: String,
    revision: Int,
    title: String,
    filters: List<Pair<String, String>>,
    restrictToRoom: Boolean = true,
    display: Int = 15,
    emptyKey: String? = null,
) {
    val actions = rememberActions()
    val copy = session.copy
    val base = "/api/v1/agents/${segment(agent)}/conversation-summaries"
    val args = filters + listOf("channelId" to route.channel.takeIf { restrictToRoom }.orEmpty(), "limit" to "15")
    val path = conversationQuery(base, *args.toTypedArray())
    var shown by remember(path) { mutableIntStateOf(display) }
    var extra by remember(path, revision) { mutableStateOf(emptyList<JSONObject>()) }
    var next by remember(path, revision) { mutableStateOf<String?>(null) }
    val read = readPage(path, revision + actions.version) { session.page(path) }
    val rows = (read.value?.rows("data").orEmpty() + extra).distinctBy { it.id }
    if (emptyKey == null && rows.isEmpty() && !read.loading && !read.failed) return
    NessieSection(title = copy(title)) {
        ConversationReadStatus(session, read, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (rows.isEmpty() && read.value != null && emptyKey != null) NessieEmptyState(copy(emptyKey))
        rows.take(shown).forEach { row ->
            val destination = row.obj("channel").id.ifEmpty { route.channel }
            val label = conversationTitle(copy, row).ifEmpty { copy("Conversation") }
            val kind = row.obj("source").text("kind")
            val source = conversationSourceTitle(copy, kind)
            val icon = when (kind) {
                "schedule" -> NessieIconName.CalendarClock
                "event" -> NessieIconName.Zap
                "project" -> NessieIconName.Checklist
                "workflow" -> NessieIconName.Automations
                "crm_watches" -> NessieIconName.Eye
                "newsletter_subscribers" -> NessieIconName.Newsletter
                "manual" -> NessieIconName.Play
                else -> null
            }
            val unread = row.optInt("unreadCount").coerceAtLeast(0)
            NessieConversationRow(label, preview = row.text("lastMessagePreview").ifBlank { null },
                time = copy.date(row.text("lastActivityAt")).ifEmpty { null },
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
        val cursor = next ?: conversationNext(read.value)
        if (shown < rows.size || cursor.isNotEmpty()) {
            NessieLoadMore(if (actions.busy == "more") NessiePagingState.Loading else NessiePagingState.More, {
                if (shown < rows.size) shown += display
                else actions.submit("more", copy("Try again")) {
                    val page = session.page(conversationQuery(base, *(args + ("cursor" to cursor)).toTypedArray()))
                    extra = extra + page.rows("data")
                    next = conversationNext(page)
                    shown += display
                }
            }, title = copy("conversation.showMore"))
        }
    }
}


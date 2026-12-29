package works.nessie.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** How many of a thread's replies a card of the threads inbox shows. */
private const val recentReplyCount = 3

/** What every card of the threads inbox needs, read once for the page. */
internal data class ThreadInboxDirectory(
    val channels: Map<String, JSONObject>,
    val agents: List<JSONObject>,
    val people: Map<String, JSONObject>,
    val family: Boolean,
    val channelsFailed: Boolean,
)

@Composable
internal fun rememberThreadInboxDirectory(session: PageSession, version: Int, channelRetry: Int): ThreadInboxDirectory {
    val channels = readPage(session.route.owner, version + channelRetry) {
        session.page("/api/v1/messaging/channels").rows("data")
    }
    val roster = readPage(session.route.owner, version) {
        session.page("/api/v1/agents?scope=all").rows("data")
    }.value.orEmpty()
    val assistant = readPage(session.route.owner, version) {
        session.get("/api/v1/messaging/personal-assistant")
    }.value?.optJSONObject("agent")
    val people = readPage(session.route.owner, version) {
        session.page("/api/v1/identity/users").rows("data")
    }.value.orEmpty()
    val viewer = readPage(session.route.owner, version) { session.get("/api/auth/me") }.value
    val family = viewer?.obj("context")?.text("teamInterface") == "family"
    return ThreadInboxDirectory(
        channels.value.orEmpty().associateBy { it.id },
        conversationRoster(roster, assistant, family, session.copy),
        people.associateBy { it.id },
        family,
        channels.failed && channels.value == null,
    )
}

internal fun PageSession.threadWord(key: String) = copy.text("ThreadInbox", key)

internal fun PageSession.threadCount(key: String, count: Int): String {
    val few = copy.locale.language == "cs" && count in 2..4
    val form = if (count == 1) "one" else if (few) "few" else "other"
    return threadWord(key + "_" + form).replace("{{count}}", count.toString())
}

/**
 * One reply thread of the threads inbox: the message it answers, its newest replies and a reply box,
 * with the conversation's own message rows and composer.
 */
@Composable
internal fun ConversationInboxCard(
    session: PageSession,
    row: JSONObject,
    directory: ThreadInboxDirectory,
    canMark: Boolean,
    marking: Boolean,
    onMarkRead: () -> Unit,
) {
    val channelId = row.text("channelId")
    val threadId = row.text("threadId")
    val rootId = row.text("rootMessageId")
    val title = row.text("threadTitle")
    val channel = directory.channels[channelId]
    val room = if (channel?.text("type") == "dm") channel.conversationLabel() else "#${row.text("channelLabel")}"
    val route = ConversationRoute(channelId, threadId, rootId, "replies", false)
    val repliesPath = "${route.threadPath}/replies/${segment(rootId)}"
    val target = if (title.isEmpty()) repliesPath else route.threadPath
    val unread = row.optBoolean("unread")
    val count = row.optInt("replyCount")
    val status = listOfNotNull(
        room.takeIf { title.isNotEmpty() },
        session.threadCount("threadInbox.replyCount", count),
        session.threadWord("threadInbox.newActivity").takeIf { unread },
    ).joinToString(" · ")
    NessieCard(Modifier.padding(horizontal = NessieSpace.s12, vertical = NessieSpace.s8)) {
        NessiePressable({ session.open(target) }) {
            NessieCardHeader(title.ifEmpty { room }, status = status)
        }
        NessieButtonRow {
            if (unread) NessieButton(
                session.threadWord(if (marking) "threadInbox.markingRead" else "threadInbox.markRead"),
                onMarkRead, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                enabled = canMark,
            )
            NessieButton(session.threadWord("threadInbox.openThread"), { session.open(target) },
                size = NessieButtonSize.Compact)
        }
        if (channel != null) InboxThread(session, route, channel, row, directory, repliesPath)
        else {
            NessieText(row.obj("root").preview(session.copy))
            NessieText(row.obj("latestReply").preview(session.copy))
        }
    }
}

@Composable
private fun InboxThread(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    row: JSONObject,
    directory: ThreadInboxDirectory,
    repliesPath: String,
) {
    val copy = session.copy
    val actions = rememberActions()
    // As in the full conversation, only a confirmed ordinary thread or a
    // ticket the viewer can edit can offer a reply box.
    val check = route.thread != channel.text("defaultThreadId") && channel.text("dashboardId").isEmpty()
    val work = if (check) {
        val ticket = readPageWithPolicy(route.channel to route.thread, actions.version, clearOnAccessLoss = true) {
            session.ticketAccess(route.channel, route.thread)
        }
        if (ticket.failed) {
            NessieErrorState(session.threadWord("threadInbox.loadError"), layout = NessieStateLayout.Inline,
                onRetry = actions::refresh)
            return
        }
        if (ticket.value == null || ticket.loading) {
            NessieSpinner(label = copy("Loading…"))
            return
        }
        ticket.value.takeIf { it.has("viewerCanPost") }
    } else null
    // Not observing: a card reads its thread when the list says it moved, and holds no live stream.
    val state = rememberConversationTranscript(session, route, false, actions)
    val latest = row.obj("latestReply").id
    LaunchedEffect(state, actions.version, state.refresh, latest) {
        try {
            state.read(session, route)
            state.failed = false
        } catch (error: CancellationException) { throw error }
        catch (error: Exception) { if (error.accessLost) state.withdraw() else state.failed = true }
    }
    if (state.failed || state.withdrawn || (state.ready && state.parent == null)) {
        NessieErrorState(session.threadWord("threadInbox.loadError"), layout = NessieStateLayout.Inline,
            onRetry = { state.refresh++ })
        return
    }
    if (!state.ready) {
        NessieSpinner(label = copy("Loading…"))
        return
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val draft = rememberConversationDraft(session, route)
    val refusal = conversationPostRefusal(channel, route.root, state.parent)
    val writable = refusal == null && work?.optBoolean("viewerCanPost") != false
    val room = if (writable) channel else JSONObject(channel.toString()).put("viewerCanPost", false)
    val changes = remember(state) { ConversationMessageChanges() }
    var thoughts by remember(state) { mutableStateOf<String?>(null) }
    val replies = state.rows.sortedBy { it.transcriptTime() }.takeLast(recentReplyCount)
    val hidden = (row.optInt("replyCount") - recentReplyCount).coerceAtLeast(0)
    @Composable fun message(value: JSONObject) {
        EmbeddedConversationMessage(session, route, room, directory.agents, directory.people, value, state,
            actions, changes, older = value.id != replies.lastOrNull()?.id, family = directory.family) { thoughts = it }
    }
    CompositionLocalProvider(
        LocalTranscriptPictures provides rememberPictures(session),
        LocalEarlierMessage provides earlierMessages(session, listOfNotNull(state.parent) + replies, directory.agents),
    ) {
        Column {
            state.parent?.let { message(it) }
            if (hidden > 0) {
                val spoken = session.threadCount("threadInbox.openEarlierReplies", hidden)
                NessieTranscriptDivider(
                    session.threadCount("threadInbox.earlierReplies", hidden),
                    Modifier.clickable { session.open(repliesPath) }.semantics { contentDescription = spoken },
                )
            }
            for (reply in replies) key(reply.id) { message(reply) }
            val pending = draft.attempt?.takeUnless { attempt ->
                attempt.optBoolean("sourcePosted") || state.rows.any { sent ->
                    conversationSendArrived(attempt.text("clientMessageId"), sent.text("clientMessageId"),
                        sent.text("role"), sent.text("userId").ifEmpty { sent.obj("author").id }, session.route.user,
                        sent.optBoolean("restricted") || sent.text("deletedAt").isNotEmpty())
                }
            }
            pending?.let { attempt ->
                NessieMessageRow(copy("You"), "", { NessieAvatar(copy("You")) },
                    state = if (draft.sending) NessieMessageState.Sending
                    else NessieMessageState.Failed(copy("conversation.couldNotSendMessage"))) {
                    TranscriptText(session, attempt.text("content"))
                }
            }
        }
    }
    if (refusal != null) ConversationPostRefusalNotice(session, refusal)
    else if (work != null) ConversationTicketNotice(session, work)
    if (writable) {
        val agent = directory.agents.firstOrNull { it.id == row.text("threadAgentId") }
        ConversationComposer(session, route, channel, agent, false, directory.agents, draft, state,
            family = directory.family)
    }
    thoughts?.let { run ->
        ConversationActivity(session, route, run, null, directory.agents, directory.people) { thoughts = null }
    }
    ConversationMessageSheets(session, route, room, state, actions, changes)
}

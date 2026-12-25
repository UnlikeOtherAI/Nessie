package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** A conversation message drawn outside the transcript, with the actions the transcript gives it. */
@Composable
internal fun EmbeddedConversationMessage(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agents: List<JSONObject>,
    people: Map<String, JSONObject>,
    value: JSONObject,
    state: ConversationTranscriptState,
    actions: PageActions,
    changes: ConversationMessageChanges,
    older: Boolean,
    family: Boolean = false,
    onThoughts: (String) -> Unit,
) {
    val copy = session.copy
    val context = LocalContext.current
    val path = "${route.threadApi}/messages/${segment(value.id)}"
    ConversationMessage(
        session, route, channel, agents, people, value, false, { state.refresh++ },
        onReact = { emoji ->
            actions.submit(value.id, copy("Try again")) {
                session.post("$path/reactions", JSONObject().put("emoji", emoji))
                state.refresh++
            }
        },
        onChooseReaction = { changes.reacting = value },
        onCopy = { text ->
            (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .setPrimaryClip(ClipData.newPlainText(copy("Messages"), text))
        },
        onEdit = { changes.editText = value.text("content"); changes.editing = value },
        onDelete = { changes.removing = value },
        onUnread = {
            actions.submit(value.id, copy("Try again")) {
                session.post("${route.threadApi}/read", JSONObject()
                    .put("rootMessageId", value.text("rootMessageId").ifEmpty { value.id })
                    .put("lastReadMessageId", value.id).put("unread", true))
            }
        },
        onThoughts = onThoughts,
        older = older,
        family = family,
    )
}

/** What this agent said here and what people asked of it by name, live, opening at the newest. */
@Composable
internal fun ConversationAgentFeed(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agent: JSONObject,
    agents: List<JSONObject>,
    people: Map<String, JSONObject>,
    family: Boolean,
    modifier: Modifier = Modifier,
) {
    val copy = session.copy
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val state = rememberConversationTranscript(session, route, true, actions)
    val changes = remember(state) { ConversationMessageChanges() }
    var thoughts by remember(state) { mutableStateOf<String?>(null) }
    val name = agent.conversationLabel()
    val rows = state.rows.sortedBy { it.transcriptTime() }.filter { row ->
        row.text("agentId") == agent.id || (row.text("role") == "user" && conversationAddresses(row, agent.id, name))
    }
    val runs = state.runs.filter { it.value.text("agentId") == agent.id && it.value.text("rootMessageId").isEmpty() }
        .toList()
    val list = rememberLazyListState()
    LaunchedEffect(rows.lastOrNull()?.id, runs.size) {
        val end = rows.size + runs.size
        if (end > 0) list.scrollToItem(end)
    }
    if (state.withdrawn) {
        NessieErrorState(copy("Conversation unavailable"), onRetry = { state.refresh++ })
        return
    }
    if (state.failed) NessieErrorState(copy("Could not load this message."), onRetry = { state.refresh++ })
    if (!state.ready && !state.failed) NessieSpinner(label = copy("Loading…"))
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    CompositionLocalProvider(
        LocalTranscriptPictures provides rememberPictures(session), LocalChatCardRevisions provides state.cards,
        LocalEarlierMessage provides earlierMessages(session, rows, agents),
    ) {
        LazyColumn(modifier.fillMaxWidth(), state = list) {
            item("earlier") {
                if (state.cursor.isNotEmpty()) NessieLoadMore(
                    if (state.older) NessiePagingState.Loading else NessiePagingState.More,
                    { scope.launch { state.previous(session, route) } },
                    title = copy("Earlier messages"),
                )
                if (state.olderFailed) NessieErrorState(copy("Could not load this message."))
            }
            items(rows, key = { "message:${it.id}" }) { row ->
                EmbeddedConversationMessage(session, route, channel, agents, people, row, state, actions, changes,
                    older = row.id != rows.lastOrNull()?.id, family = family) { thoughts = it }
            }
            items(runs, key = { "run:${it.first}" }) { (id, run) ->
                if (run.text("content").isNotEmpty()) ConversationReply(session, channel, run, agents)
                else ConversationRun(session, channel, run, agents, actions) { thoughts = id }
            }
        }
    }
    thoughts?.let { run ->
        ConversationActivity(session, route, run, state.runs[run], agents, people) { thoughts = null }
    }
    ConversationMessageSheets(session, route, channel, state, actions, changes)
}

/** Whether a message names the agent: its mention entities, or the `@name` the composer writes. */
private fun conversationAddresses(message: JSONObject, agentId: String, name: String): Boolean =
    agentId in message.obj("metadata").obj("mentions").cardStrings("agentIds") ||
        conversationContainsMention(message.text("content"), name)

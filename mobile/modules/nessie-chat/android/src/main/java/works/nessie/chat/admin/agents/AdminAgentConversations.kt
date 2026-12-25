package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val SEARCH_REST = 250L

/** Everything said with an agent and between it and other agents, newest first. */
@Composable
internal fun AdminAgentConversations(
    session: AdminSession, agentId: String,
    /** The agent's own history keeps apart what reports into it. The activity page folds its work instead. */
    history: Boolean,
    /** Raised to read the list again. */
    version: Int = 0,
) {
    // No room is on screen, so every conversation names the one it lives in.
    val route = remember { ConversationRoute("", "", "", "", false) }
    var words by remember(agentId) { mutableStateOf("") }
    var search by remember(agentId) { mutableStateOf("") }
    if (history) {
        NessiePageMargin {
            NessieSearchField(
                words, { words = it },
                placeholder = session.adminText("agentConversations.browser.searchPlaceholder"),
            )
        }
        LaunchedEffect(words) {
            if (words.isNotBlank()) delay(SEARCH_REST)
            search = words.trim()
        }
    }
    val exchanges = rememberConversationExchanges(session.page, agentId, search)
    val results = mutableListOf<ConversationResults>()
    if (history) {
        results += ConversationSummaryList(
            session.page, route, agentId, version, "conversation.ongoing", listOf("bound" to "only"), display = 5,
            search = search, allowMarkRead = true,
        )
    }
    results += ConversationSummaryList(
        session.page, route, agentId, version, "conversation.chats",
        if (history) listOf("bound" to "exclude") else emptyList(), search = search, allowMarkRead = true,
        exchanges = exchanges,
    )
    if (!history) {
        for (work in listOf("ticket", "document", "event")) key(work) {
            results += ConversationSummaryList(
                session.page, route, agentId, version, "conversation.fold.$work", listOf("work" to work),
                fold = true, allowMarkRead = true,
            )
        }
    }
    if (results.all { it == ConversationResults.Empty }) {
        NessieEmptyState(
            if (search.isEmpty()) session.adminText("agentConversations.list.empty")
            else session.adminText("agentConversations.list.noMatches"),
            icon = NessieIconName.Conversations,
        )
    }
}

/** The history of one agent, on a page of its own. */
@Composable
internal fun AdminAgentHistory(session: AdminSession, agentId: String) {
    var name by remember { mutableStateOf("") }
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(
        session.page, name.ifEmpty { session.adminText("agents.detail.title") }, onRefresh = { version++ },
    ) {
        AdminAgentLoad(
            session, AdminAgentPath.agent(agentId), version, failure = session.adminText("agents.detail.loadFailed"),
            missing = session.adminText("agents.detail.notFound"),
        ) { answer ->
            val found = answer.obj("data").text("name")
            LaunchedEffect(found) { name = found }
            AdminAgentStack { AdminAgentConversations(session, agentId, history = true, version) }
        }
    }
}

/** One exchange between agents, read from its first message to how it ended. */
@Composable
internal fun AdminAgentExchange(session: AdminSession, agentId: String, communicationId: String) {
    var title by remember { mutableStateOf("") }
    var version by remember { mutableIntStateOf(0) }
    val refused = session.adminText("agentConversations.exchange.loadFailed")
    AdminScreen(
        session.page, title.ifEmpty { session.adminText("agentConversations.panel.title") },
        onRefresh = { version++ },
    ) {
        AdminAgentLoad(
            session, AdminAgentPath.agent(agentId, "/communications/" + segment(communicationId)), version,
            failure = refused, missing = refused,
        ) { answer ->
            val detail = answer.obj("data")
            LaunchedEffect(detail) { title = detail.text("title") }
            AdminAgentStack { ExchangeMessages(session, detail) }
        }
    }
}

@Composable
private fun ExchangeMessages(session: AdminSession, detail: JSONObject) {
    val context = LocalContext.current
    val names = detail.rows("participants").associate { it.id to it.text("name") }
    val messages = detail.rows("messages")
    if (messages.isEmpty()) {
        NessieEmptyState(
            session.adminText("agentConversations.body.noMessagesYet"), icon = NessieIconName.Conversations,
        )
    }
    for (message in messages) key(message.id) {
        val author = names[message.text("agentId")] ?: session.adminText("agentConversations.panel.agent")
        val words = agentNotice(session, message.text("content"), message.optJSONObject("notice"))
        val copy = NessieMenuItem(session.adminText("common.copy"), icon = NessieIconName.Copy) {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            clipboard?.setPrimaryClip(ClipData.newPlainText(author, words))
        }
        NessieMessageRow(
            author, session.agentWords.date(message.text("createdAt")),
            avatar = {
                NessieAvatar(
                    author, icon = NessieIconName.Bot, size = NessieAvatarSize.Sm, shape = NessieAvatarShape.Tile,
                )
            },
            menu = listOf(listOf(copy)),
        ) { TranscriptText(session.page, words) }
    }
    val outcome = detail.text("outcome")
    if (outcome.isNotEmpty()) AdminAgentNote(session.adminText("agentConversations.status." + outcome))
}

/** What a message says to its reader: its own words, or why the server stopped the agent, in their language. */
internal fun agentNotice(session: AdminSession, content: String, notice: JSONObject?): String =
    session.page.copy.lastMessageLine(
        JSONObject().put("lastMessagePreview", content).put("lastMessageNotice", notice ?: JSONObject.NULL),
    )

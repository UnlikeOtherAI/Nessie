package works.nessie.chat

import androidx.compose.runtime.*

/**
 * `?repositorySetup=` on a project channel: the run sheet for that agent, set to connect a repository.
 * A link picks only an agent the channel already runs; the person still picks the computer and starts it.
 */
@Composable
internal fun ConversationRepositorySetup(session: PageSession) {
    val agentId = session.uri.getQueryParameter("repositorySetup")?.takeIf(cardUuid::matches) ?: return
    val route = ConversationRoute.parse(session) ?: return
    if (route.root.isNotEmpty() || route.section.isNotEmpty()) return
    var closed by remember(session.route.owner, session.route.address) { mutableStateOf(false) }
    if (closed) return
    val channel = readPage(route.channelApi, 0) { session.get(route.channelApi) }.value
        ?.optJSONObject("channel") ?: return
    val thread = channel.text("defaultThreadId")
    val repository = channel.text("type") == "standard" && channel.text("scope") == "project" &&
        channel.text("projectId").isNotEmpty() && channel.text("systemChannelType").isEmpty() &&
        channel.text("archivedAt").isEmpty() && !channel.optBoolean("isGroupDm")
    if (!repository || thread.isEmpty() || (route.thread.isNotEmpty() && route.thread != thread)) return
    val bound = readPage(route.channel, 0) { session.page("/api/v1/agents?scope=all").rows("data") }.value
        .orEmpty().filter { it.conversationServes(route.channel) }
    if (bound.none { it.id == agentId }) return
    // The address drops the link's question, so going back does not ask it again.
    val plain = session.uri.path.orEmpty()
    var reply by remember { mutableStateOf("") }
    ConversationComputer(
        session, thread, channel.text("projectId"), bound, session.copy("repository.launch"), 0,
        repositoryAgent = agentId,
        launched = { reply = it },
    ) {
        closed = true
        session.open(plain)
        if (reply.isNotEmpty()) session.open("${route.roomPath}/threads/${segment(thread)}/replies/${segment(reply)}")
    }
}

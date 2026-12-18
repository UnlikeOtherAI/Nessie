package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal data class ConversationRoute(
    val channel: String,
    val thread: String,
    val root: String,
    val section: String,
    val addPeople: Boolean,
) {
    val roomPath get() = "/channels/${segment(channel)}"
    val channelApi get() = "/api/v1/messaging$roomPath"
    val threadPath get() = "$roomPath/threads/${segment(thread)}"
    val threadApi get() = "/api/v1/messaging/threads/${segment(thread)}"
    val infoPath get() = (if (thread.isEmpty()) roomPath else threadPath) + "/info"

    fun messagePath(message: String, replyRoot: String = "") =
        conversationQuery(threadPath + if (replyRoot.isEmpty()) "" else "/replies/${segment(replyRoot)}",
            "message" to message)

    companion object {
        fun parse(session: PageSession): ConversationRoute? {
            val uri = session.uri
            if (uri.getQueryParameters("team").any { it != session.route.team }) return null
            val parts = uri.pathSegments
            if (parts.firstOrNull() != "channels") return null
            val channel = parts.getOrNull(1)?.takeIf { it.isNotBlank() && segment(it).isNotEmpty() } ?: return null
            val inThread = parts.getOrNull(2) == "threads"
            val thread = if (inThread) parts.getOrNull(3).orEmpty() else ""
            val section = parts.getOrNull(if (inThread) 4 else 2).orEmpty()
            val root = if (section == "replies") parts.getOrNull(5).orEmpty() else ""
            if (inThread && (thread.isEmpty() || segment(thread).isEmpty())) return null
            if (section == "replies" && (root.isEmpty() || segment(root).isEmpty())) return null
            return ConversationRoute(channel, thread, root, section, parts.takeLast(2) == listOf("members", "add"))
        }
    }
}

internal fun conversationQuery(path: String, vararg parameters: Pair<String, String>): String =
    Uri.parse(path).buildUpon().apply {
        parameters.filter { it.second.isNotEmpty() }.forEach { (name, value) -> appendQueryParameter(name, value) }
    }.build().toString()

internal suspend fun PageSession.ticketAccess(channel: String, thread: String): JSONObject {
    require(channel.isNotBlank() && thread.isNotBlank())
    val path = conversationQuery("/api/v1/tasks/threads/${segment(thread)}/ticket-work", "channelId" to channel)
    val data = page(path).get("data")
    return if (data === JSONObject.NULL) JSONObject()
        else (data as JSONObject).also { require(it.get("viewerCanPost") is Boolean) }
}

internal fun JSONObject.conversationLabel(): String =
    sequenceOf("displayName", "label", "name", "title", "email").map { text(it) }.firstOrNull { it.isNotBlank() }.orEmpty()

@Composable
internal fun ConversationPage(session: PageSession) {
    val address = remember(session.route.address, session.route.team) { ConversationRoute.parse(session) }
    val copy = session.copy
    val actions = rememberActions()
    if (address == null) {
        NessieScreen(topBar = { NessieTopBar(copy("Messages"), leading = NessieBarLeading.Back {
            session.emit("back")
        }) }) { NessieErrorState(copy("Conversation unavailable")) }
        return
    }
    val detail = readPage(address.channelApi, actions.version) { session.get(address.channelApi) }
    val directory = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/agents?scope=all").rows("data")
    }
    val assistant = readPage(session.route.owner, actions.version) {
        session.get("/api/v1/messaging/personal-assistant")
    }
    val restricted = detail.value?.text("access") == "limited"
    val channel = detail.value?.optJSONObject("channel")?.let { channelWire ->
        JSONObject(channelWire.toString()).apply {
            if (!has("viewerIsMember")) put("viewerIsMember", detail.value?.optBoolean("viewerIsMember") == true)
        }
    }
    val personal = assistant.value?.optJSONObject("agent")?.takeIf { it.id.isNotEmpty() }
    val agents = (listOfNotNull(personal) + directory.value.orEmpty()).filter { it.id.isNotEmpty() }.distinctBy { it.id }
    val agent = personal?.takeIf { assistant.value?.obj("channel")?.id == address.channel } ?: agents.firstOrNull {
        it.id == channel?.text("agentId") || it.id == channel?.text("dmAgentId") ||
            (channel != null && channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") &&
                it.conversationServes(address.channel))
    }
    val route = address.copy(thread = address.thread.ifEmpty { channel?.text("defaultThreadId").orEmpty() })
    val agentHome = address.thread.isEmpty() && agent != null && session.route.highlightMessageId.isEmpty() &&
        session.uri.getQueryParameter("message").isNullOrEmpty() && session.uri.getQueryParameter("messageId").isNullOrEmpty()
    val organisationRevision = conversationOrganisationRevision(session, route.channel, agent != null)
    // Conversation metadata can be withheld even when a room is readable.
    // Only a successful, explicit null ticket gate denotes an ordinary thread.
    val ticket = readPage(Triple(route.channel, route.thread, agentHome), actions.version + organisationRevision) {
        if (route.thread.isEmpty() || agentHome) JSONObject()
        else session.ticketAccess(route.channel, route.thread)
    }
    // The server checks the room/thread pair even if this person can read
    // both rooms. Do not start a transcript, run streams or acknowledge a
    // message while resolving a deep link to a named thread.
    if (address.thread.isNotEmpty() && (ticket.value == null || ticket.failed || channel?.id != address.channel)) {
        NessieScreen(topBar = { NessieTopBar(copy("Messages"), leading = NessieBarLeading.Back {
            session.emit("back")
        }) }) {
            if ((ticket.loading || detail.loading) && !ticket.failed && !detail.failed)
                NessieSpinner(label = copy("Loading…"))
            else NessieErrorState(copy("Conversation unavailable"), onRetry = actions::refresh)
        }
        return
    }
    val record = readPage(Triple(route.thread, route.channel, agent?.id), actions.version + organisationRevision) {
        if (address.thread.isEmpty() || agent == null) JSONObject()
        else session.get("/api/v1/agents/threads/${segment(route.thread)}/conversation")
    }
    val project = record.value?.obj("source")?.text("projectId").orEmpty()
    val ticketWork = ticket.value?.takeIf { it.has("viewerCanPost") }
    val canWrite = !ticket.loading && !ticket.failed && ticket.value != null &&
        ticketWork?.optBoolean("viewerCanPost") != false &&
        channel?.optBoolean("viewerCanPost", true) == true && channel.optBoolean("viewerIsMember", true)
    val viewer = readPage(session.route.owner, actions.version) { session.get("/api/auth/me") }
    val context = viewer.value?.obj("context")
    val family = context?.text("teamInterface") == "family"
    val workTools = context?.text("teamId") == session.route.team && context.text("standing") != "guest"
    val voice = readPage(agent?.id.orEmpty(), actions.version) {
        if (agent == null || channel == null) false
        else session.get("/api/v1/messaging/voice/capability").optBoolean("available")
    }
    val header = conversationHeaderActions(session, route, channel, agent, record.value, viewer.value, actions) +
        conversationCallActions(session, route, channel, agent != null, actions)
    val voiceAction = rememberAgentVoiceAction(session, route, agent?.takeIf { voice.value == true }, actions)
    val move = rememberConversationMove(session, route, record.value, channel, agent)
    val info = address.section == "info"
    val search = address.section == "search"
    val files = address.section == "files"
    val tools = address.section == "tools"
    val admin = viewer.value?.obj("user")?.cardStrings("roleIds").orEmpty().any { it == "admin" || it == "owner" }
    val sections = session.route.sections?.takeIf {
        it.id == session.uri.path && it.text("layout") == "picker"
    }?.rows("controls").orEmpty()
    val direct = channel?.text("type") == "dm" || agent != null
    val dashboard = !channel?.text("dashboardId").isNullOrEmpty()
    val home = address.thread.isEmpty()
    val access = agent?.let {
        triggerAccess(admin, it.optBoolean("systemManaged"), it.text("agentKind") == "personal_assistant",
            direct && !home, dashboard)
    }
    val fallbackTabs = buildList {
        if (agent != null && !home) add("conversations" to "Conversations")
        add("messages" to "Messages")
        add("files" to "Files")
        if (agent != null && access?.available == true) add("triggers" to "Triggers")
        if (!dashboard && agent?.optBoolean("todosEnabled") == true) add("to-dos" to "To-dos")
        if (!direct) add("automations" to "Automations")
        if (agent == null && (!direct || agents.any { it.conversationServes(route.channel) } ||
                !channel?.rows("personalAssistantPresences").isNullOrEmpty())) add("agents" to "Agents")
    }.map { (id, name) -> id to copy(name) }
    val offered = sections.map { it.id to it.text("label") }
        .filter { (id, label) -> label.isNotEmpty() && fallbackTabs.any { it.first == id } }
    val tabs = buildList<Pair<String, String>> {
        addAll(offered.takeIf { rows -> rows.any { it.first == "messages" } } ?: fallbackTabs)
        if (access?.sources == true && record.value?.optJSONObject("source") != null &&
            none { it.first == "triggers" }) add("triggers" to copy("Triggers"))
        if (agent != null && project.isNotEmpty()) add("tickets" to copy("conversation.tickets"))
    }.distinctBy { it.first }
    var requested by remember(session.route.owner, session.route.address) {
        mutableStateOf(session.uri.getQueryParameter("tab") ?: "messages")
    }
    val tab = selectedConversationTab(requested, tabs.map { it.first }, route.root.isNotEmpty())
    var research by remember(session.route.owner, session.route.address) {
        mutableStateOf(session.uri.getQueryParameter("research")?.let {
            it == "new" || runCatching { java.util.UUID.fromString(it).toString() == it.lowercase() }.getOrDefault(false)
        } == true)
    }
    val title = when {
        info -> copy("Details")
        search -> copy("Search messages")
        files -> copy("Files")
        tools -> copy("Conversations")
        address.root.isNotEmpty() -> copy("Thread")
        restricted -> detail.value?.conversationLabel().orEmpty()
        else -> record.value?.let { conversationTitle(copy, it) }?.ifEmpty { null } ?: agent?.conversationLabel()?.ifEmpty { null } ?: channel?.conversationLabel()?.ifEmpty { null }
            ?: copy("Messages")
    }
    val waitingForAgent = address.thread.isEmpty() && channel?.text("type") == "dm" &&
        (directory.loading || assistant.loading)
    val fullTranscript = !waitingForAgent && !info && !search && !files && !tools && route.thread.isNotEmpty()
    val list = rememberLazyListState()
    val draft = rememberConversationDraft(session, if (agentHome) address else route)
    val controller = rememberConversationTranscript(session, route, fullTranscript && !agentHome, actions)
    NessieScreen(
        scrolls = !fullTranscript || tab != "messages" || agentHome,
        topBar = {
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") },
                actions = if (channel == null || info || search || files || tools) emptyList() else listOf(
                    NessieBarAction(NessieIconName.Search, copy("Search messages")) {
                        session.open("${route.roomPath}/search")
                    },
                ),
                overflow = if (channel == null || info || search || files || tools) emptyList() else listOf(header, listOf(
                    NessieMenuItem(copy("Details"), onClick = { session.open(route.infoPath) }),
                    NessieMenuItem(copy("Files"), onClick = { session.open("${route.roomPath}/files") }),
                    NessieMenuItem(copy("Conversations"), onClick = {
                        session.open("${route.roomPath}/tools/conversations")
                    }),
                    *listOfNotNull(
                        move?.takeIf { it.offered }?.let { NessieMenuItem(copy("conversation.moveUpdates"), enabled = !it.busy, onClick = it.send) },
                        voiceAction,
                    ).toTypedArray(),
                )))
            AgentVoiceBanner(session)
        },
        bottomBar = if (channel != null && !info && !search && !files && !tools && tab == "messages" &&
            (route.thread.isNotEmpty() || agentHome) && !waitingForAgent && canWrite
        ) {
            { NessieBottomBar { ConversationComposer(session, route, channel, agent, agentHome, agents, draft, controller,
                family = family, workTools = workTools) } }
        } else null,
    ) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        when {
            detail.failed && channel == null -> NessieErrorState(copy("Conversation unavailable"), onRetry = actions::refresh)
            restricted -> ConversationLocked(session, route, detail.value ?: JSONObject(), actions)
            channel == null || waitingForAgent -> NessieSpinner(label = copy("Loading…"))
            info -> ConversationInfo(session, route, channel, agents, actions)
            search || files -> ConversationMedia(session, route, search)
            tools -> ConversationThreads(session, route, channel, agents, false, organisationRevision)
            else -> {
                if (route.root.isEmpty()) {
                    NessieChipStrip {
                        tabs.forEach { (key, label) ->
                            NessieChip(label, isSelected = tab == key, onClick = {
                                if (key == "conversations") session.open(route.roomPath) else requested = key
                            })
                        }
                    }
                }
                ConversationMoveStatus(session, route, move)
                if (ticket.failed) NessieErrorState(copy("Conversation unavailable"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                if (ticketWork != null && (!ticketWork.optBoolean("viewerCanPost", true) ||
                        ticketWork.text("messageOutcome") in setOf("work_ended", "not_followed", "trigger_disabled", "config_invalid"))) {
                    val outcome = ticketWork.text("messageOutcome").takeIf { ticketWork.optBoolean("viewerCanPost") }
                    val message = when (outcome) {
                        "work_ended" -> "This ticket’s work has ended, so a message here wakes nobody. Move the ticket into a start-work column to start it again."
                        "not_followed" -> "This ticket’s trigger does not read messages in its work thread, so a message here wakes nobody. Comment on the ticket instead."
                        "trigger_disabled" -> "This ticket’s trigger is off, so a message here wakes nobody."
                        "config_invalid" -> "This ticket’s trigger no longer matches its board, so a message here wakes nobody."
                        else -> "conversation.ticketReadOnly"
                    }
                    NessieListRow(copy(message), subtitle = ticketWork.text("taskTitle"), titleLines = Int.MAX_VALUE,
                        onClick = if (!ticketWork.optBoolean("viewerCanPost")) null else ({
                        val board = "/projects/${segment(ticketWork.text("projectId"))}/board"
                        session.open(conversationQuery(board, "task" to ticketWork.text("taskId")))
                    }))
                }
                when {
                    tab == "tickets" && project.isNotEmpty() && agent != null ->
                        ConversationTicketThreads(session, route, agent.id, project, organisationRevision)
                    tab != "messages" && route.root.isEmpty() ->
                        ConversationPanel(session, route, channel, agent, agents, tab, move, access)
                    agentHome -> ConversationThreads(session, route, channel, listOfNotNull(agent), true, organisationRevision)
                    route.thread.isNotEmpty() -> {
                        val portraits = remember(session) { TranscriptPictures(session) }
                        CompositionLocalProvider(LocalTranscriptPictures provides portraits) {
                            ConversationTranscript(
                                session, route, if (canWrite) channel else JSONObject(channel.toString()).put("viewerCanPost", false),
                                agents, controller, list, draft,
                            )
                        }
                    }
                    else -> NessieEmptyState(copy("Conversation unavailable"))
                }
            }
        }
    }
    if (research && canWrite) ConversationResearch(session, route, draft.text, { research = false }, actions)
}

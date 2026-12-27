package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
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
        NessieScreen(topBar = { PageTopBar(copy("Messages"), leading = NessieBarLeading.Back {
            session.emit("back")
        }) }) { NessieErrorState(copy("Conversation unavailable")) }
        return
    }
    val detail = readPageWithPolicy(address.channelApi, actions.version, clearOnAccessLoss = true) {
        session.get(address.channelApi)
    }
    val directory = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/agents?scope=all").rows("data")
    }
    val assistant = readPage(session.route.owner, actions.version) {
        session.get("/api/v1/messaging/personal-assistant")
    }
    val restricted = detail.value?.text("access") == "limited"
    val room = detail.value?.optJSONObject("channel")
    if (!restricted && room != null && room.id == address.channel && room.text("type") != "dm" &&
        !room.optBoolean("isGroupDm")) RememberChannelVisit(session, room.id)
    // The single-room endpoint projects the access record. Principal-bound
    // assistants are projected by the channel directory, as in ChatDirectory.
    val needsPresences = room != null && room.id == address.channel &&
        !room.has("personalAssistantPresences") && room.text("systemChannelType").isEmpty() &&
        room.text("dashboardId").isEmpty() && !restricted
    val roomDirectory = readPageWithPolicy(address.channel to needsPresences, actions.version, clearOnAccessLoss = true) {
        if (!needsPresences) JSONObject() else session.page("/api/v1/messaging/channels").rows("data")
            .firstOrNull { it.id == address.channel } ?: JSONObject()
    }
    val channel = room?.let { channelWire ->
        JSONObject(channelWire.toString()).apply {
            if (needsPresences && !roomDirectory.failed) {
                roomDirectory.value?.optJSONArray("personalAssistantPresences")?.let { put("personalAssistantPresences", it) }
            }
            if (!has("viewerIsMember")) put("viewerIsMember", detail.value?.optBoolean("viewerIsMember") == true)
        }
    }
    val personal = assistant.value?.optJSONObject("agent")?.takeIf { it.id.isNotEmpty() }
    val viewer = readPage(session.route.owner, actions.version) { session.get("/api/auth/me") }
    val context = viewer.value?.obj("context")
    val family = context?.text("teamInterface") == "family"
    // A family calls its assistant Nessie in every conversation (`assistant-name.ts`), so each author, run and
    // mention reads the same from the roster.
    val agents = conversationRoster(directory.value.orEmpty(), personal, family, copy)
    val dmAgent = directAgent(channel, directory.value.orEmpty(), assistant.value)
    val agent = if (channel?.text("type") == "dm" && channel.optBoolean("isGroupDm"))
        agents.singleOrNull { it.conversationServes(address.channel) } else dmAgent
    val route = address.copy(thread = address.thread.ifEmpty { channel?.text("defaultThreadId").orEmpty() })
    DisposableEffect(session.route.owner, route.thread, session.route.nativeBrowserClientId) {
        val enabled = session.route.nativeBrowserClientId != null
        if (enabled) session.emit("browser-thread", route.thread)
        onDispose { if (enabled) session.emit("browser-thread") }
    }
    val agentHome = address.thread.isEmpty() && dmAgent != null && session.route.highlightMessageId.isEmpty() &&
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
        NessieScreen(topBar = { PageTopBar(copy("Messages"), leading = NessieBarLeading.Back {
            session.emit("back")
        }) }) {
            if ((ticket.loading || detail.loading) && !ticket.failed && !detail.failed) {
                if (route.root.isEmpty() && route.section.isEmpty()) {
                    NessieChipStrip {
                        if (dmAgent != null) NessieChip(copy("Conversations"))
                        NessieChip(copy("Messages"), isSelected = true)
                        NessieChip(copy("Files"))
                    }
                }
                NessieSpinner(label = copy("Loading…"))
            } else NessieErrorState(copy("Conversation unavailable"), onRetry = actions::refresh)
        }
        return
    }
    val record = readPage(Triple(route.thread, route.channel, dmAgent?.id), actions.version + organisationRevision) {
        if (address.thread.isEmpty() || dmAgent == null) JSONObject()
        else session.get("/api/v1/agents/threads/${segment(route.thread)}/conversation")
    }
    val current = directRecord(route, channel, dmAgent, record.value?.takeUnless { record.failed || record.loading })
    val project = current?.ticketProject().orEmpty()
    val ticketWork = ticket.value?.takeIf { it.has("viewerCanPost") }
    val canWrite = !ticket.loading && !ticket.failed && ticket.value != null &&
        ticketWork?.optBoolean("viewerCanPost") != false &&
        channel?.optBoolean("viewerCanPost", true) == true && channel.optBoolean("viewerIsMember", true)
    // Exchanges between agents are read in the agents' administration, so they follow that section's access.
    val readsExchanges = context != null && !family &&
        (context.isNull("allowedSections") || "admin" in context.cardStrings("allowedSections"))
    val workTools = context?.text("teamId") == session.route.team && context.text("standing") != "guest"
    val voice = readPage(agent?.id.orEmpty(), actions.version) {
        if (agent == null || channel == null) false
        else session.get("/api/v1/messaging/voice/capability").optBoolean("available")
    }
    val voiceAction = rememberAgentVoiceAction(session, route, agent?.takeIf { voice.value == true }, actions,
        yourAssistant = channel?.text("systemChannelType") == "personal_assistant")
    val move = rememberConversationMove(session, route, current)
    val info = address.section == "info"
    val search = address.section == "search"
    val files = address.section == "files"
    val tools = address.section == "tools"
    val browserTool = tools && session.uri.pathSegments.lastOrNull() == "browser"
    val browserDoorway = browserDoorway(channel, agent, agents, session.route.user)
    val admin = viewer.value?.obj("user")?.cardStrings("roleIds").orEmpty().any { it == "admin" || it == "owner" }
    val direct = channel?.text("type") == "dm" || agent != null
    val dashboard = !channel?.text("dashboardId").isNullOrEmpty()
    val home = address.thread.isEmpty()
    val access = agent?.takeIf { !viewer.failed && !viewer.loading && context?.text("teamId") == session.route.team }?.let {
        val pa = it.text("agentKind") == "personal_assistant"
        val setup = current != null && context != null && allowsEmailSetup(
            pa, it.text("systemSlug"), context.text("standing") == "guest",
            if (context.isNull("allowedSections")) null else context.cardStrings("allowedSections"),
        )
        triggerAccess(admin, it.optBoolean("systemManaged"), pa, current != null, dashboard).copy(emailSetup = setup)
    }
    val tabs = buildList {
        if (dmAgent != null && !home) add("conversations" to "Conversations")
        add("messages" to "Messages")
        if (project.isNotEmpty()) add("tickets" to "conversation.tickets")
        add("files" to "Files")
        if (access?.sources == true || access?.reader == TriggerReader.Manager || dashboard && agent != null) {
            add("triggers" to "Triggers")
        }
        if (!dashboard && agent?.optBoolean("todosEnabled") == true) add("to-dos" to "To-dos")
        if (!direct) add("automations" to "Automations")
        if (agent == null && (!direct || agents.any { it.conversationServes(route.channel) } ||
                !channel?.rows("personalAssistantPresences").isNullOrEmpty())) add("agents" to "Agents")
    }.map { (id, name) -> id to copy(name) }
    var requested by remember(session.route.owner, session.route.address) {
        mutableStateOf(session.uri.getQueryParameter("tab") ?: "messages")
    }
    val tab = selectedConversationTab(requested, tabs.map { it.first }, route.root.isNotEmpty())
    // A push tap named a call to answer in this room. It opens the ring once per visit to the address.
    val namedCall = session.uri.getQueryParameter("incomingCall")?.takeIf(cardUuid::matches)
    var namedCallOpened by remember(session.route.owner, session.route.address) { mutableStateOf(false) }
    LaunchedEffect(session.route.owner, namedCall) {
        if (namedCall != null && !namedCallOpened) {
            namedCallOpened = true
            IncomingCalls.present(namedCall, address.channel)
        }
    }
    var research by remember(session.route.owner, session.route.address) {
        mutableStateOf(session.uri.getQueryParameter("research")?.let {
            it == "new" || runCatching { java.util.UUID.fromString(it).toString() == it.lowercase() }.getOrDefault(false)
        } == true)
    }
    val waitingForAgent = address.thread.isEmpty() && channel?.text("type") == "dm" &&
        (directory.initialLoading || assistant.initialLoading)
    val fullTranscript = channel != null && !waitingForAgent && !info && !search && !files && !tools &&
        route.thread.isNotEmpty()
    val list = rememberLazyListState()
    val draft = rememberConversationDraft(session, if (agentHome) address else route)
    val controller = rememberConversationTranscript(session, route, fullTranscript && !agentHome, actions)
    val call = rememberConversationCall(
        session, route, channel, agent != null, actions, organisationRevision + controller.calls, admin)
    val header = conversationHeaderActions(session, route, channel, agent, current, viewer.value, actions) + call.items
    val title = when {
        info -> copy("Details")
        search -> copy("Search messages")
        files -> copy("Files")
        browserTool -> copy("Browser")
        tools -> copy("Conversations")
        address.root.isNotEmpty() ->
            copy(if (controller.parent?.optBoolean("requiresConfirmation") == true) "Announcement" else "Thread")
        restricted -> detail.value?.conversationLabel().orEmpty()
        else -> current?.let { conversationTitle(copy, it) }?.ifEmpty { null } ?: agent?.conversationLabel()?.ifEmpty { null } ?: channel?.conversationLabel()?.ifEmpty { null }
            ?: copy("Messages")
    }
    // An external agent's room is proxied to its own product and never steered.
    val soleAgent = agent?.id.takeIf {
        channel?.text("type") == "dm" && channel.optBoolean("isGroupDm") != true &&
            channel.text("systemChannelType") != "external_agent"
    }.orEmpty()
    val responding = agent != null || channel?.text("systemChannelType") == "personal_assistant" ||
        channel?.rows("personalAssistantPresences")?.isNotEmpty() == true ||
        agents.any { it.conversationServes(route.channel) }
    SideEffect {
        controller.soleAgent = soleAgent
        controller.responding = responding
    }
    val composing = !info && !search && !files && !tools && tab == "messages" &&
        (route.thread.isNotEmpty() || agentHome) && !waitingForAgent && !controller.withdrawn
    val refusal = channel?.takeIf { composing }?.let { conversationPostRefusal(it, route.root, controller.parent) }
    val reminders = rememberReminderDoorway(session, route, route.thread.isNotEmpty() && !agentHome &&
        channel != null && channel.text("systemChannelType").isEmpty() &&
        (channel.text("type") == "dm" || channel.optBoolean("viewerIsMember")))
    val availability = if (channel != null && !info && !search && !files && !tools && !restricted && !waitingForAgent &&
        agent != null && channel.text("type") == "dm" && !channel.optBoolean("isGroupDm")) {
        rememberAgentAvailability(session, agent, privateRoom = true)
    } else null
    NessieScreen(
        scrolls = !fullTranscript || tab != "messages" || agentHome,
        topBar = {
            PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") },
                actions = if (channel == null || info || search || files || tools) emptyList() else listOfNotNull(
                    reminders,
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
                        browserDoorway?.let {
                            NessieMenuItem(copy("Browser"), onClick = { session.open("${route.roomPath}/tools/browser") })
                        },
                        move?.takeIf { it.offered }?.let { NessieMenuItem(copy("conversation.moveUpdates"), enabled = !it.busy, onClick = it.send) },
                        voiceAction,
                    ).toTypedArray(),
                )))
            AgentVoiceBanner(session)
            if (channel != null && !info && !search && !files && !tools && !restricted && route.root.isEmpty()) {
                NessieChipStrip {
                    tabs.forEach { (key, label) ->
                        NessieChip(label, isSelected = tab == key, onClick = {
                            if (key == "conversations") session.open(route.roomPath) else requested = key
                        })
                    }
                }
            }
        },
        bottomBar = if (refusal != null) {
            { NessieBottomBar { ConversationPostRefusalNotice(session, refusal) } }
        } else if (channel != null && composing && canWrite) {
            { NessieBottomBar {
                if (!agentHome && route.thread.isNotEmpty() && channel.optBoolean("viewerIsMember", true)) {
                    ConversationWaiting(session, route, controller)
                }
                if (!agentHome) SteeringThreadRow(session, route, agents,
                    steeringReach(controller.runs.values, route.root, controller.soleAgent, session.route.user))
                ConversationComposer(session, route, channel, agent, agentHome, agents, draft, controller,
                    family = family, workTools = workTools)
            } }
        } else null,
    ) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (channel != null && !info && !search && !files && !tools && !restricted && !waitingForAgent) {
            ChatSupervisionNotice(session, channel.text("id"), family)
            if (route.root.isEmpty()) ConversationAnnouncementNote(copy, channel)
            val inference = availability?.value?.optJSONObject("inference")
            if (route.root.isEmpty() && channel.text("dmUserId") == session.route.user &&
                inference != null && inference.text("provider") == "executor/chatgpt") {
                ConversationPlanUsage(session, inference)
            }
            call.running?.let { ConversationCallBanner(session, it) }
        }
        when {
            detail.failed && channel == null -> NessieErrorState(copy("Conversation unavailable"), onRetry = actions::refresh)
            restricted -> ConversationLocked(session, route, detail.value ?: JSONObject(), actions)
            channel == null || waitingForAgent -> NessieSpinner(label = copy("Loading…"))
            info -> ConversationInfo(session, route, channel, agents, actions)
            search || files -> ConversationMedia(session, route, search,
                agent?.takeIf { channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") })
            browserTool -> ConversationBrowserTool(session, route.thread, browserDoorway)
            tools -> ConversationThreads(session, route, channel, agents, false, organisationRevision,
                readsExchanges = readsExchanges)
            else -> {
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
                        ConversationPanel(session, route, channel, agent, agents, tab, move, access, actions)
                    agentHome -> ConversationThreads(session, route, channel, listOfNotNull(agent), true,
                        organisationRevision, canWrite, readsExchanges = readsExchanges)
                    route.thread.isNotEmpty() -> {
                        val portraits = rememberPictures(session)
                        // The conversation's live browser lies over the messages and never over the composer.
                        Box(Modifier.fillMaxSize()) {
                            Column(Modifier.fillMaxSize()) {
                                CompositionLocalProvider(
                                    LocalTranscriptPictures provides portraits,
                                    LocalAgentAvailability provides availability,
                                ) {
                                    ConversationTranscript(
                                        session, route, if (canWrite) channel else
                                            JSONObject(channel.toString()).put("viewerCanPost", false),
                                        agents, controller, list, draft,
                                        empty = if (channel.text("systemChannelType") == "external_agent" && canWrite) ({
                                            ConversationExternalIntro(session, channel) { prompt ->
                                                if (draft.attempt == null) {
                                                    draft.text = prompt
                                                    draft.requested = true
                                                }
                                            }
                                        }) else null,
                                        family = family,
                                    )
                                }
                            }
                            browserDoorway?.let { ConversationBrowserMiniature(session, route, channel, it) }
                        }
                    }
                    else -> NessieEmptyState(copy("Conversation unavailable"))
                }
            }
        }
    }
    // An existing brief supplies its own viewer permissions. Only starting
    // a new brief requires the ability to post to this conversation.
    if (research && (canWrite || session.uri.getQueryParameter("research") != "new")) {
        ConversationResearch(session, route, safeChatDraft(draft.text), { research = false }, actions)
    }
}

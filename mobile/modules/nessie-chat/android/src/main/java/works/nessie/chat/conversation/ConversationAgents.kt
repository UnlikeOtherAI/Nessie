package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationAgents(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agents: List<JSONObject>, actions: PageActions,
) {
    val copy = session.copy
    val canPlace = channel.optBoolean("viewerCanManageAgents")
    val readOnly = channel.optBoolean("adminOnlyPosting")
    val path = "/api/v1/agents?scope=all"
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
        session.page(path).rows("data").filter { it.id.isNotEmpty() }.distinctBy { it.id }
    }
    val pictures = rememberPictures(session)
    var query by remember(route.channel) { mutableStateOf("") }
    var selected by remember(route.channel) { mutableStateOf("") }
    val directory = read.value ?: agents.takeIf { read.loading && !read.accessLost }.orEmpty()
    val placed = directory.filter { it.conversationServes(route.channel) }
    val available = read.value.orEmpty().filterNot {
        it.conversationServes(route.channel) ||
            it.text("agentKind") == "personal_assistant" ||
            (it.optBoolean("systemManaged") && it.text("surfacePolicy") == "dm_only")
    }

    if (!canPlace) NessieText(copy("Only an organisation owner or admin can add or remove agents here."))
    NessieButton(copy("Create agent"), { session.open("/admin/agents/new") }, size = NessieButtonSize.Compact)
    NessieSearchField(query, { query = it }, placeholder = copy("Search agents"))
    ConversationReadStatus(session, read, actions)
    val search = query.trim()
    listOf(true to placed, false to available).forEach { (inRoom, candidates) ->
        val matches = candidates.filter {
            it.conversationLabel().contains(search, ignoreCase = true) ||
                it.text("role").contains(search, ignoreCase = true)
        }
        NessieSection(title = copy(if (inRoom) "In this channel" else "Add to this channel")) {
            matches.forEach { agent -> key(agent.id) {
                val picture = rememberPersonPicture(pictures, agentPicturePaths(agent, session.route.user))
                val name = agent.conversationLabel()
                val scope = when {
                    agent.optBoolean("systemManaged") && agent.text("agentKind") != "personal_assistant" -> "Global"
                    agent.text("visibility") == "private" -> "Private"
                    else -> "Shared"
                }
                NessieListRow(name, subtitle = listOf(agent.text("role"), copy(scope))
                    .filter(String::isNotEmpty).joinToString(" · "),
                    leading = NessieRowLeading.Avatar(
                        name, image = menuPicture(picture), icon = NessieIconName.Bot,
                        shape = NessieAvatarShape.Tile, presence = agentStatusPresence(agent.text("status")),
                    ),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = if (read.loading || read.failed) null else ({ selected = agent.id }))
            } }
            if (read.value != null && matches.isEmpty()) {
                NessieEmptyState(copy(if (inRoom) "No agents are bound to this channel yet." else "No agents available."))
            }
        }
    }
    if (canPlace && readOnly) NessieText(copy(readOnlyAgentBinding))
    read.value?.takeUnless { read.loading || read.failed }
        ?.firstOrNull { it.id == selected }?.let { agent ->
            ConversationAgentActions(session, route, agent, canPlace, readOnly, actions) { selected = "" }
        }
    ConversationAssistantPresences(session, route, channel, actions)
}

/** The dot beside an agent's picture, from its live status (`agentStatusDotClass`). */
internal fun agentStatusPresence(status: String): NessiePresence = when (status) {
    "error" -> NessiePresence.Unavailable
    "waiting_approval", "waiting_input" -> NessiePresence.Away
    "executing", "thinking" -> NessiePresence.Online
    else -> NessiePresence.Offline
}

private const val readOnlyAgentBinding =
    "Agents cannot work in a read-only channel. Allow members to post before adding an agent."

@Composable
private fun ConversationAgentActions(
    session: PageSession, route: ConversationRoute, agent: JSONObject, canPlace: Boolean,
    readOnly: Boolean, actions: PageActions, close: () -> Unit,
) {
    val copy = session.copy
    val base = "/api/v1/agents/${segment(agent.id)}"
    val placed = agent.conversationServes(route.channel)
    NessieActions(agent.conversationLabel(), true, close, buildList {
        add(NessieMenuItem(copy("Open agent page")) { session.open("/admin/agents/${segment(agent.id)}") })
        if (!agent.optBoolean("systemManaged")) {
            add(NessieMenuItem(copy("Duplicate"), enabled = actions.busy == null) {
                actions.submit("clone", copy("Try again")) {
                    val cloned = session.post("$base/clone", JSONObject())
                    if (cloned.id.isEmpty()) throw PageFailure("AGENT_NOT_FOUND")
                    actions.refresh()
                    session.open("/admin/agents/${segment(cloned.id)}")
                }
            })
        }
        if (canPlace && (placed || !readOnly)) {
            add(NessieMenuItem(copy(if (placed) "Remove" else "Add"), destructive = placed,
                enabled = actions.busy == null) {
                actions.submitRecovering("binding", { conversationBindingError(copy, it) }) {
                    if (placed) {
                        session.exchange("$base/bindings/${segment(route.channel)}", "DELETE")
                    } else {
                        session.post("$base/bindings", JSONObject().put("channelId", route.channel))
                    }
                    actions.refresh()
                }
            })
        }
    })
}

private fun conversationBindingError(copy: PageCopy, failure: Exception): String =
    copy(when ((failure as? PageFailure)?.detail?.text("code")) {
        "AGENT_VISIBILITY_PRIVATE" ->
            "Private agents cannot work in shared channels. Change the agent’s visibility to Team before adding it."
        "AGENT_BINDING_CROSS_TEAM" ->
            "This agent belongs to another team. Choose an agent from this channel’s team."
        "AGENT_BINDING_READ_ONLY_CHANNEL" -> readOnlyAgentBinding
        else -> "Try again"
    })

@Composable
internal fun ConversationAssistantPresences(
    session: PageSession, route: ConversationRoute, channel: JSONObject, actions: PageActions,
) {
    val user = session.route.user
    if (user.isEmpty() || !channel.optBoolean("viewerIsMember") ||
        channel.text("dashboardId").isNotEmpty() || channel.text("systemChannelType").isNotEmpty()) return

    val copy = session.copy
    val path = "${route.channelApi}/personal-assistant"
    val read = readConversationDirectoryEntry(session, route, actions)
    NessieSection(title = copy("Personal Assistant presences")) {
        ConversationReadStatus(session, read, actions)
        val presences = read.value?.rows("personalAssistantPresences") ?: return@NessieSection
        val mine = presences.any { it.text("principalUserId") == user }
        presences.forEach { presence ->
            val own = presence.text("principalUserId") == user
            val name = if (own) copy("Personal Assistant") else
                presence.text("displayName").ifEmpty { copy("Personal Assistant") }
            NessieListRow(name,
                leading = NessieRowLeading.Avatar(name, icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile))
        }
        if (!read.loading && !read.failed) {
            NessieListRow(copy(if (mine) "Remove my assistant" else "Add my assistant"),
                destructive = mine, onClick = if (actions.busy != null) null else ({
                    actions.submit("assistant-presence", copy("Try again")) {
                        if (mine) session.exchange(path, "DELETE") else session.post(path, JSONObject())
                        actions.refresh()
                    }
                }))
        }
    }
}

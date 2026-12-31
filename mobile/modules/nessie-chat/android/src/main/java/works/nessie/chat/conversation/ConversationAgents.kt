package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationAgents(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agents: List<JSONObject>, actions: PageActions,
    memberQuery: String? = null,
) {
    val copy = session.copy
    val room = channel.text("type") == "standard" && channel.text("systemChannelType").isEmpty()
    val canPlace = room && channel.optBoolean("viewerCanManageAgents")
    val canOpen = LocalAgentPagesAllowed.current
    var candidate by remember(route.channel) { mutableStateOf("") }
    var adding by remember(route.channel, canPlace) { mutableStateOf(false) }
    val readOnly = channel.optBoolean("adminOnlyPosting")
    val path = "/api/v1/agents?scope=all"
    val read = readPageWithPolicy(path to canPlace, actions.version, clearOnAccessLoss = true) {
        if (!canPlace) emptyList() else session.page(path).rows("data").filter { it.id.isNotEmpty() }.distinctBy { it.id }
    }
    val pictures = rememberPictures(session)
    var query by remember(route.channel) { mutableStateOf("") }
    var selected by remember(route.channel) { mutableStateOf("") }
    var removing by remember(route.channel, canPlace) { mutableStateOf("") }
    val directory = if (read.accessLost) emptyList() else if (canPlace && read.value != null) {
        read.value.orEmpty()
    } else agents
    val placed = directory.filter { it.conversationServes(route.channel) }
    val available = read.value.orEmpty().filterNot {
        it.conversationServes(route.channel) ||
            it.text("visibility") == "private" || it.text("agentKind") == "personal_assistant" ||
            (it.optBoolean("systemManaged") && it.text("surfacePolicy") == "dm_only")
    }

    if (memberQuery == null) {
        NessieSearchField(query, { query = it }, placeholder = copy("Search agents"))
    }
    if (canPlace) ConversationReadStatus(session, read, actions)
    val search = (memberQuery ?: query).trim()
    val canAdd = canPlace && !readOnly && available.isNotEmpty() && read.rosterReady && search.isEmpty()
    listOf(true to placed, false to available).forEach { (inRoom, candidates) ->
        if (!inRoom && (!canAdd || !adding)) return@forEach
        if (inRoom && !room && candidates.isEmpty()) return@forEach
        val term = if (inRoom) search else candidate.trim()
        val matches = candidates.filter { it.matchesAgentSearch(term) }
        if (inRoom && matches.isEmpty() && search.isNotEmpty()) {
            if (memberQuery == null && !channel.matchesAssistantSearch(copy, search)) {
                NessieEmptyState(copy("Nobody here matches that search."))
            }
            return@forEach
        }
        NessieSection(title = copy(if (inRoom) "Agents" else "Add to this channel")) {
            if (!inRoom) NessieSearchField(candidate, { candidate = it }, placeholder = copy("Search agents"))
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
                    accessory = if (canOpen || canPlace) NessieRowAccessory.Chevron else null,
                    onClick = when {
                        canPlace && read.rosterReady -> ({ selected = agent.id })
                        canOpen -> ({ session.open("/admin/agents/${segment(agent.id)}") })
                        else -> null
                    })
                if (inRoom) {
                    if (canOpen && !agent.optBoolean("systemManaged")) {
                        NessieLink(copy("agentInfo.openActivity"), {
                            session.open("/admin/agents/${segment(agent.id)}?tab=activity")
                        })
                    }
                    ConversationAgentDocumentsLink(session, agent)
                }
            } }
            if (read.rosterReady && matches.isEmpty() && search.isEmpty()) {
                NessieEmptyState(copy(if (inRoom) "No agents are bound to this channel yet." else "No agents available."))
            }
        }
    }
    if (canAdd) NessieLink(copy(if (adding) "Done" else "Add agent"), { candidate = ""; adding = !adding })
    if (memberQuery == null && canOpen) {
        NessieButton(copy("Create agent"), { session.open("/admin/agents/new") }, size = NessieButtonSize.Compact)
    }
    read.value?.takeUnless { read.loading || read.failed }
        ?.firstOrNull { it.id == selected }?.let { agent ->
            ConversationAgentActions(session, route, agent, canPlace, readOnly, actions,
                added = { adding = false },
                requestRemoval = { removing = agent.id }, close = { selected = "" })
        }
    placed.firstOrNull { canPlace && read.rosterReady && it.id == removing }?.let { agent ->
        NessieConfirm(true, copy("channel.removeMemberQuestion", agent.conversationLabel()),
            copy("Remove"), copy("Cancel"), onConfirm = {
                removing = ""
                actions.submitRecovering("binding", { conversationBindingError(copy, it) }) {
                    session.exchange("/api/v1/agents/${segment(agent.id)}/bindings/${segment(route.channel)}", "DELETE")
                    actions.refresh()
                }
            }, onDismiss = { removing = "" })
    }
    ConversationAssistantPresences(session, route, channel, actions, search)
}

/** The dot beside an agent's picture, from its live status (`agentStatusDotClass`). */
internal fun agentStatusPresence(status: String): NessiePresence = when (status) {
    "error" -> NessiePresence.Unavailable
    "waiting_approval", "waiting_input" -> NessiePresence.Away
    "executing", "thinking" -> NessiePresence.Online
    else -> NessiePresence.Offline
}

internal fun JSONObject.matchesAgentSearch(search: String) =
    conversationLabel().contains(search, ignoreCase = true) || text("role").contains(search, ignoreCase = true)

internal fun JSONObject.matchesAssistantSearch(copy: PageCopy, search: String) =
    rows("personalAssistantPresences").any {
        it.text("displayName").ifEmpty { copy("Personal Assistant") }.contains(search, ignoreCase = true)
    }

private const val readOnlyAgentBinding =
    "Agents cannot work in a read-only channel. Allow members to post before adding an agent."

@Composable
private fun ConversationAgentActions(
    session: PageSession, route: ConversationRoute, agent: JSONObject, canPlace: Boolean,
    readOnly: Boolean, actions: PageActions, added: () -> Unit, requestRemoval: () -> Unit, close: () -> Unit,
) {
    val copy = session.copy
    val base = "/api/v1/agents/${segment(agent.id)}"
    val placed = agent.conversationServes(route.channel)
    val canOpen = LocalAgentPagesAllowed.current
    NessieActions(agent.conversationLabel(), true, close, buildList {
        if (canOpen) add(NessieMenuItem(copy("Open agent page")) { session.open("/admin/agents/${segment(agent.id)}") })
        if (canOpen && !agent.optBoolean("systemManaged")) {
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
                if (placed) requestRemoval()
                else actions.submitRecovering("binding", { conversationBindingError(copy, it) }) {
                    session.post("$base/bindings", JSONObject().put("channelId", route.channel))
                    added()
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
    session: PageSession, route: ConversationRoute, channel: JSONObject, actions: PageActions, search: String = "",
) {
    val user = session.route.user
    if (user.isEmpty() || (channel.text("type") != "dm" && !channel.optBoolean("viewerIsMember")) ||
        channel.text("dashboardId").isNotEmpty() || channel.text("systemChannelType").isNotEmpty()) return

    val copy = session.copy
    var removing by remember(route.channel, user) { mutableStateOf(false) }
    val path = "${route.channelApi}/personal-assistant"
    val read = readConversationDirectoryEntry(session, route, actions)
    val shown = read.value?.rows("personalAssistantPresences").orEmpty().filter {
        it.text("displayName").ifEmpty { copy("Personal Assistant") }.contains(search, ignoreCase = true)
    }
    if (search.isNotEmpty() && shown.isEmpty()) return
    NessieSection(title = copy("Personal Assistant presences")) {
        ConversationReadStatus(session, read, actions)
        val presences = read.value?.rows("personalAssistantPresences") ?: return@NessieSection
        val mine = presences.any { it.text("principalUserId") == user }
        shown.forEach { presence ->
            val own = presence.text("principalUserId") == user
            val name = if (own) copy("Personal Assistant") else
                presence.text("displayName").ifEmpty { copy("Personal Assistant") }
            NessieListRow(name,
                leading = NessieRowLeading.Avatar(name, icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile))
        }
        if (search.isEmpty() && read.rosterReady) {
            NessieListRow(copy(if (mine) "Remove my assistant" else "Add my assistant"),
                destructive = mine, onClick = if (actions.busy != null) null else ({
                    if (mine) removing = true else actions.submit("assistant-presence", copy("Try again")) {
                        session.post(path, JSONObject())
                        actions.refresh()
                    }
                }))
            if (mine && removing) NessieConfirm(true, copy("channel.removeMemberQuestion", copy("Personal Assistant")),
                copy("Remove"), copy("Cancel"), onConfirm = {
                    removing = false
                    actions.submit("assistant-presence", copy("Try again")) {
                        session.exchange(path, "DELETE")
                        actions.refresh()
                    }
                }, onDismiss = { removing = false })
        }
    }
}

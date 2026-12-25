package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private enum class AdminAgentAccessPanel { Check, Browser, Email, Clients }

/** Who may use and change an agent, and what the agent itself may use. */
@Composable
internal fun AdminAgentAccess(
    session: AdminSession, agent: AdminAgentRecord, proposed: Map<String, Boolean>,
    onProposed: (Map<String, Boolean>) -> Unit,
    /** Reads the agent again after a change to its own record. */
    reload: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    var panel by remember { mutableStateOf<AdminAgentAccessPanel?>(null) }
    val takesGrants = !agent.builtIn || agent.slug in setOf("dashboard-designer", "cfo", "app-release-agent")
    val servesClients = !agent.builtIn && (!agent.isPrivate || agent.isAssistant)
    val editable = !agent.builtIn && !agent.isAssistant && agent.canEdit(session.viewer)

    if (!agent.builtIn) AccessPeople(session, agent, actions, reload)
    else if (!takesGrants) AdminAgentNote(session.adminText("agentPage.builtIn.description"))
    AdminAgentProblem(actions)
    NessieSection {
        if (takesGrants) {
            val refused = if (agent.value.optBoolean("browserEnabled")) null
            else session.adminText("agentPage.access.noBrowser")
            AccessDoorway(session, AdminAgentAccessPanel.Browser, NessieIconName.Globe, refused) { panel = it }
        }
        AccessDoorway(session, AdminAgentAccessPanel.Email, NessieIconName.Mail) { panel = it }
        if (servesClients) {
            AccessDoorway(
                session, AdminAgentAccessPanel.Clients, NessieIconName.Conversations,
                session.adminText("agentPage.access.clientsChannels.intro"),
            ) { panel = it }
        }
    }
    AdminAgentLoad(session, "/api/v1/identity/accounts/access-check-capability", quiet = true) { answer ->
        if (answer.obj("data").optBoolean("allowed")) NessieSection {
            AccessDoorway(session, AdminAgentAccessPanel.Check, NessieIconName.ShieldCheck) { panel = it }
        }
    }
    if (takesGrants) {
        AccessGrantDoorways(session)
        if (!agent.builtIn) AccessCrm(session, agent)
    }
    NessieSectionHeader(session.adminText("agentPage.access.toolsAndApps"))
    AdminAgentLine(
        if (editable) session.adminText("agentPage.access.editDescription")
        else session.adminText("agentPage.access.readDescription"),
    )
    AdminAgentTools(session, agent, editable, proposed, onProposed)

    val shown = panel
    NessieSheet(
        shown?.let { accessTitle(session, it) }.orEmpty(), isPresented = shown != null, onClose = { panel = null },
        size = NessieSheetSize.Large,
    ) {
        when (shown) {
            AdminAgentAccessPanel.Check -> AdminAgentCheck(session, agent.id)
            AdminAgentAccessPanel.Browser -> AdminAgentBrowser(session, agent, reload)
            AdminAgentAccessPanel.Email -> AdminAgentEmail(session, agent.id)
            AdminAgentAccessPanel.Clients -> AccessClients(session, agent.id)
            null -> Unit
        }
    }
}

private fun accessTitle(session: AdminSession, panel: AdminAgentAccessPanel): String = when (panel) {
    AdminAgentAccessPanel.Check -> session.adminText("agentPage.access.checkAccess")
    AdminAgentAccessPanel.Browser -> session.adminText("agentPage.access.cloudBrowser")
    AdminAgentAccessPanel.Email -> session.adminText("agentPage.access.email")
    AdminAgentAccessPanel.Clients -> session.adminText("agentPage.access.clientsChannels.title")
}

@Composable
private fun AccessDoorway(
    session: AdminSession, target: AdminAgentAccessPanel, icon: NessieIconName, subtitle: String? = null,
    open: (AdminAgentAccessPanel) -> Unit,
) {
    NessieListRow(
        accessTitle(session, target), subtitle = subtitle, leading = NessieRowLeading.Icon(icon),
        accessory = NessieRowAccessory.Chevron, subtitleLines = 3, onClick = { open(target) },
    )
}

@Composable
private fun AccessPeople(
    session: AdminSession, agent: AdminAgentRecord, actions: AdminAgentActions, reload: () -> Unit,
) {
    var moving by remember { mutableStateOf(false) }
    val toTeam = agent.ownership == AdminAgentRecord.Ownership.Person
    val admin = session.viewer.isOwnerOrAdmin
    val mayMove = when (agent.ownership) {
        AdminAgentRecord.Ownership.Person -> admin || agent.owner == session.viewer.userId
        AdminAgentRecord.Ownership.Team -> admin
        else -> false
    }
    val move = if (toTeam) session.adminText("agents.ownership.transferTeam")
    else session.adminText("agents.ownership.takeOwnership")
    NessieSection {
        val use = if (agent.isPrivate) session.adminText("agentPage.access.privateAgent")
        else session.adminText("agentPage.access.sharedAgent")
        NessieListRow(
            session.adminText("agentPage.access.whoMayUse"),
            subtitle = use + " " + session.adminText("agentPage.access.visibilityFixed"), subtitleLines = 4,
        )
        if (!agent.isPrivate && agent.kind == "shared") MemberChats(session, agent, actions, reload)
        if (agent.ownership != AdminAgentRecord.Ownership.System) {
            NessieListRow(
                session.adminText("agentPage.access.whoMayChange"),
                subtitle = agentOwnership(agent.value, session.viewer.userId, session.page.copy),
            )
            if (mayMove) {
                NessieListRow(
                    move, leading = NessieRowLeading.Icon(NessieIconName.Person), onClick = { moving = true },
                )
            }
        }
    }
    NessieConfirm(
        isPresented = moving,
        title = if (toTeam) session.adminText("agents.ownership.transferTitle", "name" to agent.name)
        else session.adminText("agents.ownership.claimTitle", "name" to agent.name),
        confirmTitle = move, cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            moving = false
            actions.run("owner") {
                val owner = if (toTeam) null else session.viewer.userId
                session.put(AdminAgentPath.agent(agent.id), agentBody("ownerUserId" to owner))
                reload()
            }
        },
        onDismiss = { moving = false },
        message = if (toTeam) session.adminText("agents.ownership.transferBody")
        else session.adminText("agents.ownership.claimBody"),
        destructive = false,
    )
}

@Composable
private fun MemberChats(
    session: AdminSession, agent: AdminAgentRecord, actions: AdminAgentActions, reload: () -> Unit,
) {
    val allowed = agent.value.optBoolean("memberConversations")
    val admin = session.viewer.isOwnerOrAdmin
    NessieSwitchRow(
        session.adminText("agentPage.access.memberChats.label"), allowed,
        { next ->
            actions.run("chats", session.adminText("agentPage.access.memberChats.error")) {
                session.put(AdminAgentPath.agent(agent.id, "/member-conversations"), agentBody("allowed" to next))
                reload()
            }
        },
        detail = if (admin) session.adminText("agentPage.access.memberChats.description") else null,
        isBusy = actions.busy == "chats",
        lockedReason = when {
            admin -> null
            allowed -> session.adminText("agentPage.access.memberChats.readerOn")
            else -> session.adminText("agentPage.access.memberChats.readerOff")
        },
    )
}

/** Where the grants an agent's own page does not hold are made: computers, apps, accounts and research. */
@Composable
private fun AccessGrantDoorways(session: AdminSession) {
    @Composable
    fun row(title: String, detail: String, icon: NessieIconName, address: String) = NessieListRow(
        title, subtitle = detail, leading = NessieRowLeading.Icon(icon), accessory = NessieRowAccessory.Chevron,
        subtitleLines = 3, onClick = { session.open(address) },
    )
    NessieSection(title = session.adminText("agentPage.access.computersAppsResearch")) {
        row(
            session.adminText("agentPage.access.openComputers"), session.adminText("agentPage.access.computerGrant"),
            NessieIconName.Computer, "/admin/computers",
        )
        row(
            session.adminText("agentPage.access.openApps"), session.adminText("agentPage.access.appGrant"),
            NessieIconName.Apps, "/admin/apps",
        )
        row(
            session.adminText("agentPage.access.openAccounts"), session.adminText("agentPage.access.accountGrant"),
            NessieIconName.Connections, "/admin/personal/accounts",
        )
        row(
            session.adminText("agentPage.access.openResearch"), session.adminText("agentPage.access.researchGrant"),
            NessieIconName.Search, "/admin/apps/deep-water?tab=agents",
        )
    }
}

/** What the agent may do in the team's CRM, or what stands in its way. */
@Composable
private fun AccessCrm(session: AdminSession, agent: AdminAgentRecord) {
    val path = "/api/v1/integrations/products/deep-crm/agent-tools"
    AdminAgentLoad(session, AdminAgentPath.query(path, "agentId" to agent.id), quiet = true) { tools ->
        AdminAgentLoad(session, "/api/v1/integrations/products", quiet = true) { products ->
            val product = products.rows("data").firstOrNull { it.text("slug") == "deep-crm" }
            CrmRow(session, tools.obj("data").rows("teams"), product?.obj("crm") ?: JSONObject())
        }
    }
}

@Composable
private fun CrmRow(session: AdminSession, teams: List<JSONObject>, readiness: JSONObject) {
    val team = "team" to session.viewer.teamName.ifEmpty { session.adminText("deepCrm.team.thisTeam") }
    val state = readiness.text("state")
    val viewer = readiness.obj("viewer")
    val icon = NessieRowLeading.Icon(NessieIconName.Contacts)
    val own = teams.firstOrNull { it.text("teamId") == session.viewer.teamId }
    if (own != null) {
        val enabled = own.obj("counts").agentWhole("enabled")
        val total = own.obj("counts").agentWhole("tools")
        val acts = if (viewer.opt("signedIn") == false) session.adminText("deepCrm.access.notSignedIn")
        else session.adminText("deepCrm.access.actsAsYou")
        NessieSection {
            NessieListRow(
                if (enabled == 0) session.adminText("deepCrm.access.noToolsYet", team)
                else session.adminText("deepCrm.access.toolsOn", team, "enabled" to enabled, "total" to total),
                subtitle = acts + "\n" + session.adminText("deepCrm.access.unattended"), leading = icon,
                subtitleLines = 6,
            )
        }
        return
    }
    val off = state == "not_selected"
    if (off || state == "not_synced" || state == "needs_reauthorization") {
        val admin = viewer.optBoolean("canConfigure")
        NessieSection {
            NessieListRow(
                if (off) session.adminText("deepCrm.access.notOn", team)
                else session.adminText("deepCrm.access.notSynced", team),
                subtitle = when {
                    admin && off -> session.adminText("deepCrm.access.chooseInSettings")
                    admin -> session.adminText("deepCrm.access.openApp")
                    off -> session.adminText("deepCrm.access.askAdmin")
                    else -> session.adminText("deepCrm.access.askAdminToSync")
                },
                leading = icon, accessory = if (admin) NessieRowAccessory.Chevron else null, subtitleLines = 3,
                onClick = if (admin) ({ session.open("/admin/apps/deep-crm") }) else null,
            )
        }
        return
    }
    val reason = readiness.obj("health").text("reason")
    if (state == "unavailable" && (reason == "not_configured" || reason == "deployment_fault")) {
        NessieSection { NessieListRow(session.adminText("deepCrm.access.notConfigured"), leading = icon) }
    }
}

/** The customer channels an agent works on, each opened on its own page. */
@Composable
private fun AccessClients(session: AdminSession, agentId: String) {
    AdminAgentLoad(
        session, "/api/v1/comms/agents/" + segment(agentId) + "/clients-channels",
        failure = session.adminText("agentPage.access.clientsChannels.error"),
    ) { answer ->
        val rows = answer.obj("data").rows("channels")
        AdminAgentStack {
            if (rows.isEmpty()) {
                NessieEmptyState(
                    session.adminText("agentPage.access.clientsChannels.empty"), icon = NessieIconName.Conversations,
                )
            } else {
                NessieSection {
                    for (row in rows) key(row.text("endpointId")) {
                        NessieListRow(
                            row.text("label"), subtitle = clientsDetail(session, row),
                            accessory = NessieRowAccessory.Chevron, subtitleLines = 7,
                            onClick = { session.open("/comms/accounts/" + segment(row.text("endpointId"))) },
                        )
                    }
                }
            }
            if (rows.any { it.text("provider") == "web" }) {
                AdminAgentNote(session.adminText("agentPage.access.clientsChannels.visitorRule"))
            }
            AdminAgentButton(session.adminText("agentPage.access.clientsChannels.openChannels")) {
                session.open("/comms/accounts")
            }
        }
    }
}

private fun clientsDetail(session: AdminSession, row: JSONObject): String {
    val provider = row.text("provider")
    val mode = row.text("mode")
    val shown = if (provider == "email" && mode == "auto") "draft" else mode
    val lines = mutableListOf<String?>(
        session.adminText("comms.providers." + provider),
        if (provider == "email") session.adminText("comms.agents.emailModes." + shown)
        else session.adminText("comms.agents.modes." + shown),
    )
    if (mode == "draft" || mode == "auto") {
        lines += if (row.optBoolean("hasInstructions"))
            session.adminText("agentPage.access.clientsChannels.instructionsSet")
        else session.adminText("agentPage.access.clientsChannels.noInstructions")
    }
    lines += when {
        row.text("status") == "disconnected" -> session.adminText("agentPage.access.clientsChannels.disconnected")
        row.text("status") == "read_only" -> session.adminText("agentPage.access.clientsChannels.readOnly")
        !row.optBoolean("authorized") -> session.adminText("agentPage.access.clientsChannels.needsRenewal")
        else -> null
    }
    val chat = row.optJSONObject("websiteChat")
    if (chat != null) {
        val folders = session.agentWords.list(chat.rows("answerFolders").map { it.text("name") })
        lines += if (folders.isEmpty()) session.adminText("agentPage.access.clientsChannels.noFolders")
        else session.adminText("agentPage.access.clientsChannels.folders", "folders" to folders)
        lines += if (chat.optBoolean("autoRepliesPaused")) session.adminText("agentPage.access.clientsChannels.paused")
        else session.adminText(
            "agentPage.access.clientsChannels.repliesToday", "limit" to chat.agentWhole("autoRepliesPerDay"),
            "today" to chat.agentWhole("autoRepliesToday"),
        )
    }
    return agentJoined(*lines.toTypedArray(), separator = "\n")
}

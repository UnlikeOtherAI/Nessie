package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

private enum class AdminAgentScope(val address: String) { Mine("mine"), Shared("shared"), BuiltIn("built-in") }

/** Every agent the reader may see, by whose it is. */
@Composable
internal fun AdminAgentsList(session: AdminSession) {
    var scope by remember {
        val asked = session.query["scope"]
        mutableStateOf(AdminAgentScope.entries.firstOrNull { it.address == asked } ?: AdminAgentScope.Shared)
    }
    var removing by remember { mutableStateOf<AdminAgentRecord?>(null) }
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("agents.list.title"), onRefresh = { version++ }) {
        AdminAgentsHomeTabs(session)
        NessiePageMargin {
            NessieButton(
                session.adminText("agents.list.newAgent"), icon = NessieIconName.Plus,
                variant = NessieButtonVariant.Primary, fullWidth = true,
                onClick = { session.open("/admin/agents/new") },
            )
        }
        NessieSection {
            NessieListRow(
                session.adminText("workflows.workflows"),
                leading = NessieRowLeading.Icon(NessieIconName.Automations),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/automations/workflows/designer?schema=2") },
            )
        }
        NessieChipStrip {
            for (item in AdminAgentScope.entries) key(item) {
                NessieChip(title(session, item), isSelected = item == scope, onClick = { scope = item })
            }
        }
        AdminAgentFeed(session, "/api/v1/agents?listTab=${scope.address}&scope=all&limit=25", version) { rows ->
            if (rows.isEmpty()) {
                NessieEmptyState(nothing(session, scope), icon = NessieIconName.Bot)
            } else {
                NessieSection(footer = purpose(session, scope)) {
                    for (row in rows) key(row.id) {
                        AdminAgentsListRow(session, row, scope != AdminAgentScope.Shared) { removing = it }
                    }
                }
            }
        }
    }
    AdminAgentRemoval(session, removing, onClose = { removing = null }) {
        removing = null
        version++
    }
}

private fun title(session: AdminSession, scope: AdminAgentScope): String = when (scope) {
    AdminAgentScope.Mine -> session.adminText("agents.list.tabs.mine.label")
    AdminAgentScope.Shared -> session.adminText("agents.list.tabs.shared.label")
    AdminAgentScope.BuiltIn -> session.adminText("agents.list.tabs.built-in.label")
}

private fun purpose(session: AdminSession, scope: AdminAgentScope): String = when (scope) {
    AdminAgentScope.Mine -> session.adminText("agents.list.tabs.mine.description")
    AdminAgentScope.Shared -> session.adminText("agents.list.tabs.shared.description")
    AdminAgentScope.BuiltIn -> session.adminText("agents.list.tabs.built-in.description")
}

private fun nothing(session: AdminSession, scope: AdminAgentScope): String = when (scope) {
    AdminAgentScope.Mine -> session.adminText("agents.list.tabs.mine.empty")
    AdminAgentScope.Shared -> session.adminText("agents.list.tabs.shared.empty")
    AdminAgentScope.BuiltIn -> session.adminText("agents.list.tabs.built-in.empty")
}

/** The three homes of the Agents section, which are pages of their own. */
@Composable
private fun AdminAgentsHomeTabs(session: AdminSession) {
    val tabs = buildList {
        add(NessieTab("/admin/agents", session.adminText("shell.adminNav.adminNavigation.items.agents")))
        if (session.viewer.isOwnerOrAdmin) {
            add(NessieTab("/admin/site-agents", session.adminText("shell.adminNav.adminNavigation.items.siteAgents")))
        }
        add(NessieTab("/admin/agent-store", session.adminText("shell.adminNav.adminNavigation.items.agentStore")))
    }
    NessieTabStrip("/admin/agents", { if (it != "/admin/agents") session.open(it) }, tabs)
}

@Composable
private fun AdminAgentsListRow(
    session: AdminSession, row: JSONObject, showsVisibility: Boolean, onDelete: (AdminAgentRecord) -> Unit,
) {
    val agent = remember(row) { AdminAgentRecord(row) }
    val address = "/admin/agents/" + segment(agent.id)
    val availability = rememberAdminAgentAvailability(session, agent)
    val menu = buildList {
        if (availability?.repair == true) {
            add(NessieMenuItem(
                session.adminText("agents.availability.repair"), icon = NessieIconName.Settings,
                onClick = { session.open(address) },
            ))
        }
        if (agent.canEdit(session.viewer)) {
            add(NessieMenuItem(
                session.adminText("agents.list.deleteNamed", "name" to agent.name), icon = NessieIconName.Trash,
                destructive = true, onClick = { onDelete(agent) },
            ))
        }
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        AdminAgentRow(
            session, agent.name, Modifier.weight(1f), attachment = agent.picture(session.viewer),
            subtitle = agentJoined(agent.role, agent.status(session), agent.ownerLine(session), availability?.label),
            meta = when {
                !showsVisibility -> null
                agent.isPrivate -> session.adminText("agents.visibility.private")
                else -> session.adminText("agents.visibility.shared")
            },
            onClick = { session.open(address) },
        )
        if (menu.isNotEmpty()) NessieMoreButton(listOf(menu))
    }
}

/** Asks every half a minute whether the computer behind the agent's model still answers. */
@Composable
internal fun rememberAdminAgentAvailability(session: AdminSession, agent: AdminAgentRecord): AdminAgentAvailability? {
    if (!AdminAgentAvailability.appliesTo(agent)) return null
    val path = AdminAgentPath.agent(agent.id, "/availability")
    var version by remember(path) { mutableIntStateOf(0) }
    RefreshWhileShown { version++ }
    val read = readPage(path, version) { session.get(path) }
    // A failed read leaves the state unknown, which is what the row then says.
    val value = if (read.failed) JSONObject() else read.value ?: return null
    val owns = !agent.builtIn && agent.owner == session.viewer.userId
    return AdminAgentAvailability.of(session, value, agent, owns)
}

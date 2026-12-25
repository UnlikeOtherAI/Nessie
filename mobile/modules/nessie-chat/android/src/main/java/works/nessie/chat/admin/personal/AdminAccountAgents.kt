package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Which agents may use an account. */
@Composable
internal fun AdminAccountAgents(session: AdminSession, accountId: String) {
    val actions = rememberActions()
    val path = ADMIN_ACCOUNTS_PATH + "/" + segment(accountId) + "/agents"
    AdminPersonalProblem(actions.error)
    AdminPersonalLoad(
        session, "admin-account-agents-$accountId", actions.version, load = { session.get(path) },
        failure = session.adminText("settingsConnections.accountsPresentation.couldNotLoadAgents"),
    ) { data ->
        val rule = data.text("rule")
        val listed = rule == "listed"
        val manages = data.optBoolean("canManage")
        val tools = data.text("toolsLabel")
        val reason = data.text("manageReason")
        val agents = data.rows("agents")
        if (listed) {
            AdminPersonalHint(
                if (tools == "Gmail tools") {
                    session.adminText("settingsConnections.accountsPresentation.gmailSwitchRule")
                } else {
                    session.adminText("settingsConnections.accountsPresentation.switchRule")
                })
        }
        if ((!listed || !manages) && reason.isNotEmpty()) NessiePageMargin { NessieNotice(reason) }
        if (agents.isEmpty() && rule != "not_used") {
            NessieEmptyState(
                session.adminText("settingsConnections.accountsPresentation.noAgents"),
                message = session.adminText("settingsConnections.accountsPresentation.noAgentsBody"))
        }
        if (agents.isNotEmpty()) {
            NessieSection {
                agents.forEach { agent ->
                    val id = agent.text("agentId")
                    key(id) {
                        val detail = listOf(
                            agent.text("role"), adminAgentTools(session, agent, tools),
                            adminAgentRule(session, agent, rule),
                        ).filter { it.isNotEmpty() }.joinToString(" · ")
                        if (listed) {
                            NessieSwitchRow(
                                adminAgentChoice(session, agent), agent.optBoolean("allowed"),
                                { allowed ->
                                    actions.adminSave(session, id) {
                                        session.put(
                                            path + "/" + segment(id), JSONObject().put("allowed", allowed))
                                    }
                                },
                                detail = detail, isBusy = actions.busy == id,
                                lockedReason = if (manages) null else detail)
                        } else {
                            NessieListRow(
                                adminAgentChoice(session, agent), subtitle = detail,
                                accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                                onClick = { session.open("/admin/agents/" + segment(id)) })
                        }
                    }
                }
            }
        }
        if (listed && tools.isNotEmpty()) {
            AdminPersonalHint(
                session.adminText(
                    "settingsConnections.accountsPresentation.needTool", "tools" to tools.lowercase()))
        }
    }
}

private fun adminAgentTools(session: AdminSession, agent: JSONObject, label: String): String {
    val state = agent.text("tools")
    if (label.isEmpty() || state.isEmpty()) return ""
    val word = if (state == "on") {
        session.adminText("settings.common.enabled")
    } else {
        session.adminText("settings.common.disabled")
    }
    return "$label: $word"
}

private fun adminAgentRule(session: AdminSession, agent: JSONObject, rule: String): String {
    val allowed = agent.optBoolean("allowed")
    return when (rule) {
        "assigned_agents" -> if (allowed) {
            session.adminText("settingsConnections.accountsPresentation.ruleRunsThis")
        } else {
            session.adminText("settingsConnections.accountsPresentation.ruleOtherModel")
        }
        "browser_grant" -> if (allowed) {
            session.adminText("settingsConnections.accountsPresentation.ruleHasBrowser")
        } else {
            session.adminText("settingsConnections.accountsPresentation.ruleNoBrowser")
        }
        "requester" -> if (agent.opt("allowed") == false) {
            session.adminText("settingsConnections.accountsPresentation.ruleOff")
        } else {
            ""
        }
        else -> ""
    }
}

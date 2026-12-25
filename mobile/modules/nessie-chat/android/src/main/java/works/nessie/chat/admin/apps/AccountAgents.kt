package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import org.json.JSONObject
import works.nessie.ui.*

/** An agent's name followed by whether it is private or shared, as agents are told apart when chosen. */
internal fun appsAgentName(session: AdminSession, name: String, visibility: String): String {
    val word = if (visibility == "private") {
        session.adminText("agents.visibility.private")
    } else {
        session.adminText("agents.visibility.shared")
    }
    return "$name — $word"
}

/** Which agents may use one connected account, given as `kind:id`, with the switch where there is one. */
@Composable
internal fun AccountAgentsBlock(session: AdminSession, accountId: String) {
    val path = "/api/v1/identity/accounts/${segment(accountId)}/agents"
    val write = rememberAppsWrite(session)
    AppsRead(
        session, "agents-$accountId", { session.get(path) },
        session.adminText("settingsConnections.accountsPresentation.couldNotLoadAgents"),
    ) { data, reload ->
        val rule = data.text("rule")
        val listed = rule == "listed"
        val agents = data.rows("agents")
        val tools = data.text("toolsLabel")
        AppsStack {
            if (listed) {
                AppsProse(
                    if (tools == "Gmail tools") {
                        session.adminText("settingsConnections.accountsPresentation.gmailSwitchRule")
                    } else {
                        session.adminText("settingsConnections.accountsPresentation.switchRule")
                    },
                )
            }
            val manageReason = data.appsText("manageReason")
            if ((!listed || !data.optBoolean("canManage")) && manageReason != null) AppsProse(manageReason)
            AppsFailure(write.failure)
            if (agents.isEmpty() && rule != "not_used") {
                NessieEmptyState(
                    session.adminText("settingsConnections.accountsPresentation.noAgents"),
                    message = session.adminText("settingsConnections.accountsPresentation.noAgentsBody"),
                    icon = NessieIconName.Bot,
                )
            } else if (agents.isNotEmpty()) {
                NessieSection {
                    agents.forEach { agent ->
                        key(agent.text("agentId")) {
                            AccountAgentRow(session, data, agent, write.busy) { allowed ->
                                write.run(session.adminText("common.forms.actionFailed")) {
                                    session.put(
                                        "$path/${segment(agent.text("agentId"))}", appsBody("allowed" to allowed),
                                    )
                                    reload()
                                }
                            }
                        }
                    }
                }
            }
            if (listed && tools.isNotEmpty()) {
                AppsProse(
                    session.adminText(
                        "settingsConnections.accountsPresentation.needTool",
                        "tools" to tools.lowercase(session.page.copy.locale),
                    ),
                )
            }
        }
    }
}

@Composable
private fun AccountAgentRow(
    session: AdminSession, data: JSONObject, agent: JSONObject, busy: Boolean, onSet: (Boolean) -> Unit,
) {
    val rule = data.text("rule")
    val name = appsAgentName(session, agent.text("name"), agent.text("visibility"))
    val detail = appsJoin(
        agent.appsText("role"), accountToolLine(session, data, agent), accountRuleLine(session, rule, agent),
    )
    val allowed = agent.optBoolean("allowed")
    if (rule == "listed" && data.optBoolean("canManage")) {
        NessieSwitchRow(name, allowed, { if (!busy) onSet(it) }, detail = detail, isBusy = busy)
    } else if (rule == "listed") {
        NessieListRow(
            name, subtitle = detail,
            accessory = NessieRowAccessory.Value(
                if (allowed) session.adminText("settings.common.enabled")
                else session.adminText("settings.common.disabled"),
            ),
            subtitleLines = 4,
        )
    } else {
        NessieListRow(
            name, subtitle = detail, accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
            onClick = { session.open("/admin/agents/${segment(agent.text("agentId"))}") },
        )
    }
}

private fun accountToolLine(session: AdminSession, data: JSONObject, agent: JSONObject): String? {
    val label = data.appsText("toolsLabel") ?: return null
    val state = agent.appsText("tools") ?: return null
    val word = if (state == "on") {
        session.adminText("settings.common.enabled")
    } else {
        session.adminText("settings.common.disabled")
    }
    return "$label: $word"
}

private fun accountRuleLine(session: AdminSession, rule: String, agent: JSONObject): String? {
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
        "requester" -> if (agent.appsBool("allowed") == false) {
            session.adminText("settingsConnections.accountsPresentation.ruleOff")
        } else {
            null
        }
        else -> null
    }
}

package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import org.json.JSONObject
import works.nessie.ui.*

/** How a connected account is said on screen, the same wherever it is listed. */
internal object AccountCopy {
    fun statusLabel(session: AdminSession, word: String): String = when (word) {
        "connected" -> session.adminText("settingsConnections.accountsPresentation.statusConnected")
        "needs_attention" -> session.adminText("settingsConnections.accountsPresentation.statusAttention")
        "not_finished" -> session.adminText("settingsConnections.accountsPresentation.statusNotFinished")
        "turned_off" -> session.adminText("settingsConnections.accountsPresentation.statusOff")
        else -> session.adminText("settingsConnections.accountsPresentation.statusError")
    }

    fun tone(word: String): NessieTone = when (word) {
        "connected" -> NessieTone.Success
        "needs_attention" -> NessieTone.Warning
        "not_finished" -> NessieTone.Accent
        "turned_off" -> NessieTone.Neutral
        else -> NessieTone.Danger
    }

    fun ownerLine(session: AdminSession, account: JSONObject): String? {
        val owner = account.obj("owner")
        return when (owner.text("kind")) {
            "team" -> session.adminText(
                "settingsConnections.accountsPresentation.sharedWith", "name" to owner.text("name"),
            )
            "organisation" -> session.adminText("settingsConnections.accountsPresentation.wholeCompany")
            else -> if (owner.optBoolean("isViewer")) null else owner.appsText("displayName")
        }
    }

    fun agentsSummary(session: AdminSession, account: JSONObject): String {
        val agents = account.obj("agents")
        val count = agents.optInt("count")
        return when (agents.text("rule")) {
            "listed" -> when (count) {
                0 -> if (account.text("kind") == "mailbox" && account.obj("owner").text("kind") == "team") {
                    session.adminText("settingsConnections.accountsPresentation.sharedMailboxSetup")
                } else {
                    session.adminText("settingsConnections.accountsPresentation.noAgentMayUse")
                }
                1 -> session.adminText("settingsConnections.accountsPresentation.oneAgentMayUse")
                else -> session.adminText(
                    "settingsConnections.accountsPresentation.agentsMayUse", "count" to count,
                )
            }
            "requester" -> session.adminText("settingsConnections.accountsPresentation.anyAgent")
            "assigned_agents" -> when (count) {
                0 -> session.adminText("settingsConnections.accountsPresentation.noAgentRuns")
                1 -> session.adminText("settingsConnections.accountsPresentation.oneAgentRuns")
                else -> session.adminText("settingsConnections.accountsPresentation.agentsRun", "count" to count)
            }
            "browser_grant" -> session.adminText("settingsConnections.accountsPresentation.cloudAgents")
            else -> session.adminText("settingsConnections.accountsPresentation.unused")
        }
    }

    /** A person's own account sits under their settings; a team's or company's under Company connections. */
    fun path(account: JSONObject): String {
        val id = segment(account.id)
        if (account.text("scope") != "person") return "/admin/connections/$id"
        val google = account.text("kind") == "comms" && account.text("service") == "google"
        return if (google) "/settings/google/$id" else "/settings/accounts/$id"
    }
}

/** Connected accounts as rows: the service, what needs doing and who may use each. */
@Composable
internal fun AccountRows(
    session: AdminSession, accounts: List<JSONObject>, path: (JSONObject) -> String = AccountCopy::path,
) {
    NessieSection {
        accounts.forEach { account ->
            key(account.id) {
                val status = account.obj("status")
                val word = status.text("word")
                val service = appsJoin(
                    account.appsText("serviceName"), account.appsText("detail"),
                    AccountCopy.ownerLine(session, account),
                )
                val help = if (word == "connected") null else status.appsText("sentence")
                val lines = listOfNotNull(service, help, AccountCopy.agentsSummary(session, account))
                NessieListRow(
                    appsLabel(account), subtitle = lines.filter { it.isNotEmpty() }.joinToString("\n"),
                    accessory = NessieRowAccessory.Pill(
                        AccountCopy.statusLabel(session, word), AccountCopy.tone(word),
                    ),
                    subtitleLines = 6, onClick = { session.open(path(account)) },
                )
            }
        }
    }
}

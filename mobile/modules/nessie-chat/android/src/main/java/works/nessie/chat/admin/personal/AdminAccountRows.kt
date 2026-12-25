package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_ACCOUNTS_PATH = "/api/v1/identity/accounts"

internal fun adminAccountStatusWord(session: AdminSession, word: String): String = when (word) {
    "connected" -> session.adminText("settingsConnections.accountsPresentation.statusConnected")
    "error" -> session.adminText("settingsConnections.accountsPresentation.statusError")
    "needs_attention" -> session.adminText("settingsConnections.accountsPresentation.statusAttention")
    "not_finished" -> session.adminText("settingsConnections.accountsPresentation.statusNotFinished")
    else -> session.adminText("settingsConnections.accountsPresentation.statusOff")
}

internal fun adminAccountOwner(session: AdminSession, account: JSONObject): String {
    val owner = account.obj("owner")
    return when (owner.text("kind")) {
        "team" -> session.adminText(
            "settingsConnections.accountsPresentation.sharedWith", "name" to owner.text("name"))
        "organisation" -> session.adminText("settingsConnections.accountsPresentation.wholeCompany")
        else -> if (owner.optBoolean("isViewer")) "" else owner.text("displayName")
    }
}

internal fun adminAccountAgents(session: AdminSession, account: JSONObject): String {
    val agents = account.obj("agents")
    val count = agents.optInt("count")
    return when (agents.text("rule")) {
        "listed" -> when {
            count == 0 && account.text("kind") == "mailbox" && account.obj("owner").text("kind") == "team" ->
                session.adminText("settingsConnections.accountsPresentation.sharedMailboxSetup")
            count == 0 -> session.adminText("settingsConnections.accountsPresentation.noAgentMayUse")
            count == 1 -> session.adminText("settingsConnections.accountsPresentation.oneAgentMayUse")
            else -> session.adminText(
                "settingsConnections.accountsPresentation.agentsMayUse", "count" to count)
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

/** The part of a listed account's id after its kind: the record's own id. */
internal fun adminAccountRawId(id: String): String = id.substringAfter(':')

/** Where an account's own page lives: the person's settings for their own, Admin for shared ones. */
internal fun adminAccountPage(session: AdminSession, account: JSONObject): String {
    val id = segment(account.id)
    if (account.text("scope") != "person") return "/admin/connections/$id"
    val google = account.text("kind") == "comms" && account.text("service") == "google"
    return adminPersonalPath(session, (if (google) "google/" else "accounts/") + id)
}

@Composable
internal fun AdminAccountRow(session: AdminSession, account: JSONObject) {
    val status = account.obj("status")
    val service = listOf(account.text("serviceName"), account.text("detail"), adminAccountOwner(session, account))
        .filter { it.isNotEmpty() }.joinToString(" · ")
    val help = if (status.text("word") == "connected") "" else status.text("sentence")
    val detail = listOf(service, help, adminAccountAgents(session, account))
        .filter { it.isNotEmpty() }.joinToString("\n")
    NessieListRow(
        account.text("label"), subtitle = detail,
        meta = adminAccountStatusWord(session, status.text("word")),
        accessory = NessieRowAccessory.Chevron, subtitleLines = 8,
        onClick = { session.open(adminAccountPage(session, account)) })
}

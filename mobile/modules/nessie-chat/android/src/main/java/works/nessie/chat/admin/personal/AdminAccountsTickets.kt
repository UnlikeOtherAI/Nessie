package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_BOARD_PATH = "/api/v1/tasks/board-sources"
private val adminBoardNames = mapOf("jira" to "Jira", "linear" to "Linear", "trello" to "Trello", "github" to "GitHub")

internal fun adminBoardProviderName(provider: String): String = adminBoardNames[provider] ?: provider

/** Signs in to a project tool in the system browser; false when the person closed it. */
internal suspend fun adminAuthorizeBoard(
    session: AdminSession, host: ClientsAccountAuthorization, provider: String, connectionId: String? = null,
): Boolean {
    val state = UUID.randomUUID().toString()
    val returning = JSONObject().put("app", host.app).put("transport", "session").put("state", state)
    val body = JSONObject().put("nativeReturn", returning)
    if (connectionId != null) body.put("reauthorizeConnectionId", connectionId)
    val started = session.post("$ADMIN_BOARD_PATH/connections/${segment(provider)}/start", body)
    val uri = Uri.parse(started.text("authorizeUrl"))
    check(session.page.active() && uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null)
    val callback = Uri.parse(host.authenticate(uri.toString(), state) ?: return false)
    check(AccountConnections.callbackValid(callback, host.scheme, provider, state))
    check("connected" in callback.queryParameterNames)
    return session.page.active()
}

private fun adminOffersOauth(entry: JSONObject): Boolean {
    val methods = entry.optJSONArray("methods") ?: return false
    return (0 until methods.length()).any { methods.optString(it) == "oauth" }
}

/** The accounts a person connected for project boards, and the tools this deployment can sign in to. */
@Composable
internal fun AdminAccountsTickets(session: AdminSession, parent: PageActions) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    val failed = session.adminText("settingsConnections.projectTools.connectError")
    NessieSectionHeader(session.adminText("settingsConnections.projectTools.title"))
    AdminPersonalHint(session.adminText("settingsConnections.projectTools.description"))
    AdminPersonalLoad(
        session, "admin-board-providers", 0,
        load = { adminPersonalList(session, "$ADMIN_BOARD_PATH/providers") },
        failure = session.adminText("settingsConnections.projectTools.loadError"),
    ) { entries ->
        val keyOnly = entries.filter { !adminOffersOauth(it) && !it.isNull("apiKeyForm") }
        if (keyOnly.isNotEmpty()) {
            val names = keyOnly.joinToString(", ") { adminBoardProviderName(it.text("provider")) }
            AdminPersonalHint(
                session.adminText("settingsConnections.projectTools.keyOnly", "providers" to names))
        }
        NessieSection {
            entries.filter { adminOffersOauth(it) }.forEach { entry ->
                val provider = entry.text("provider")
                key(provider) {
                    NessieListRow(
                        session.adminText(
                            "settingsConnections.projectTools.connect",
                            "provider" to adminBoardProviderName(provider)),
                        leading = NessieRowLeading.Icon(NessieIconName.Plus),
                        onClick = {
                            if (host != null) {
                                actions.adminSave(session, failure = failed, reload = false) {
                                    if (adminAuthorizeBoard(session, host, provider)) parent.refresh()
                                }
                            }
                        })
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
    AdminAccountsList(session, parent.version, "tickets")
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_VISIBILITY_KEY = "calendar.teamVisibility"
private val adminVisibilities = listOf("guests", "everything", "busy", "nothing")

/** What teammates see of the person's calendar in the team's week. */
@Composable
internal fun AdminAccountsCalendar(session: AdminSession) {
    val actions = rememberActions()
    NessieSectionHeader(session.adminText("settingsConnections.calendarSharing.title"))
    AdminPersonalHint(session.adminText("settingsConnections.calendarSharing.description"))
    AdminPersonalLoad(
        session, "admin-calendar-visibility", actions.version,
        load = {
            val data = session.get(adminScopedSettingsPath(listOf(ADMIN_VISIBILITY_KEY)))
            adminSetting(data, ADMIN_VISIBILITY_KEY)
        },
    ) { setting ->
        val raw = setting.text("value")
        val current = when {
            setting.isNull("value") -> "busy"
            raw in adminVisibilities -> raw
            else -> "nothing"
        }
        NessieSection {
            adminVisibilities.forEach { value ->
                key(value) {
                    NessieChoiceRow(
                        session.adminText("settingsConnections.calendarSharing.${value}"), current == value,
                        {
                            actions.adminSave(
                                session,
                                failure = session.adminText("settingsConnections.calendarSharing.saveFailed"),
                            ) {
                                val body = JSONObject().put("scope", "user").put("locked", false)
                                    .put("value", value)
                                session.put(
                                    "/api/v1/workflows/settings/scoped/" + segment(ADMIN_VISIBILITY_KEY), body)
                            }
                        },
                        detail = session.adminText("settingsConnections.calendarSharing.${value}Help"))
                }
            }
            NessieListRow(
                session.adminText("settingsConnections.calendarSharing.openTeamCalendar"),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open("/calendar?tab=team") })
        }
    }
    AdminPersonalProblem(actions.error)
}

private class AdminCalendarAsk(
    val id: String, val connectionId: String, val provider: String, val title: String, val detail: String,
    val capabilities: List<String>,
)

private fun adminMicrosoftScopes(connection: JSONObject): Set<String> {
    val prefix = "https://graph.microsoft.com/"
    val scopes = connection.optJSONArray("grantedScopes") ?: return emptySet()
    return (0 until scopes.length())
        .map { scopes.optString(it).trim().lowercase().removePrefix(prefix) }.toSet()
}

private fun adminCalendarAsks(session: AdminSession, connections: List<JSONObject>): List<AdminCalendarAsk> =
    connections.filter { it.text("status") != "disconnected" }.flatMap { connection ->
        val provider = connection.text("provider")
        val account = "account" to connection.text("externalUserId")
        val allow = session.adminText("settingsConnections.calendarSharing.allowCalendar")
        val scopes = adminMicrosoftScopes(connection)
        val canWrite = "calendars.readwrite" in scopes
        val canRead = canWrite || "calendars.read" in scopes
        buildList {
            if (provider == "microsoft" && !canRead) {
                add(AdminCalendarAsk(
                    "needs-" + connection.id, connection.id, provider, allow,
                    session.adminText("settingsConnections.calendarSharing.microsoftNeedsCalendar", account),
                    listOf("calendar.read")))
            }
            if ((provider == "google" || provider == "microsoft") &&
                connection.text("healthReason") == "calendar_not_allowed"
            ) {
                add(AdminCalendarAsk(
                    "refused-" + connection.id, connection.id, provider, allow,
                    session.adminText("settingsConnections.calendarSharing.calendarRefused", account),
                    listOf("calendar.read")))
            }
            if (provider == "microsoft" && canRead && !canWrite) {
                add(AdminCalendarAsk(
                    "changes-" + connection.id, connection.id, provider,
                    session.adminText("settingsConnections.calendarSharing.allowChanges"),
                    session.adminText("settingsConnections.calendarSharing.microsoftReadOnly", account),
                    listOf("calendar.read", "calendar.write")))
            }
        }
    }

/** The one step a connected account still needs before its calendar can be read or changed. */
@Composable
internal fun AdminAccountsCalendarAccess(session: AdminSession) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    AdminPersonalLoad(
        session, "admin-calendar-access", actions.version,
        load = { session.get("/api/v1/comms/connections").rows("connections") },
        failure = session.adminText("settingsConnections.page.accountListError"),
    ) { connections ->
        val asks = adminCalendarAsks(session, connections)
        AdminPersonalProblem(actions.error)
        if (asks.isNotEmpty()) {
            NessieSection {
                asks.forEach { ask ->
                    key(ask.id) {
                        NessieListRow(
                            ask.title, subtitle = ask.detail,
                            leading = NessieRowLeading.Icon(NessieIconName.Key), subtitleLines = 4,
                            onClick = {
                                if (host != null) {
                                    actions.adminSave(
                                        session,
                                        failure = session.adminText("settingsConnections.page.callbackRetry"),
                                    ) {
                                        adminAuthorizeConsent(
                                            session, host, ask.provider, ask.capabilities,
                                            connectionId = ask.connectionId)
                                    }
                                }
                            })
                    }
                }
            }
        }
    }
}

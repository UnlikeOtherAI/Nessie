package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** The viewer's own project tool connection: signing in again, and removing it. */
@Composable
internal fun TicketsAccountBlock(session: AdminSession, connectionId: String, onGone: () -> Unit) {
    AppsRead(
        session, "tickets-$connectionId",
        { session.envelope("/api/v1/tasks/board-sources/connections").rows("data") },
        session.adminText("settingsConnections.accountPage.loadError"),
    ) { rows, _ ->
        rows.firstOrNull { it.id == connectionId && it.optBoolean("isOwnedByViewer") }?.let { row ->
            TicketsControls(session, row, onGone)
        }
    }
}

private fun ticketsProviderName(provider: String): String = when (provider) {
    "jira" -> "Jira"
    "linear" -> "Linear"
    "trello" -> "Trello"
    else -> "GitHub"
}

@Composable
private fun TicketsControls(session: AdminSession, row: JSONObject, onGone: () -> Unit) {
    var removing by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    val remove = session.adminText("settingsConnections.projectTools.remove")
    val provider = row.text("provider")
    AppsStack {
        if (row.text("authMethod") == "oauth") {
            AppsAction(
                session.adminText("settingsConnections.projectTools.reconnect"),
                variant = NessieButtonVariant.Primary, disabled = write.busy,
            ) {
                write.run(session.adminText("settingsConnections.projectTools.connectError")) {
                    val answer = session.post(
                        "/api/v1/tasks/board-sources/connections/${segment(provider)}/start",
                        appsBody("reauthorizeConnectionId" to row.id, "externalBrowser" to true),
                    )
                    session.openExternal(answer.text("authorizeUrl"))
                }
            }
        }
        AppsFailure(write.failure)
        AppsAction(remove, destructive = true, disabled = write.busy) { removing = true }
    }
    NessieConfirm(
        removing,
        session.adminText(
            "settingsConnections.projectTools.removeTitle", "provider" to ticketsProviderName(provider),
        ),
        confirmTitle = remove,
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            write.run(session.adminText("settingsConnections.projectTools.removeError")) {
                session.delete("/api/v1/tasks/board-sources/connections/${segment(row.id)}")
                onGone()
            }
        },
        onDismiss = { removing = false },
        message = session.adminText("settingsConnections.projectTools.removeBody"),
    )
}

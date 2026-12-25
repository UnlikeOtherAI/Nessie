package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Adding a team address: connect the mailbox, choose its agents, then offer it to Clients. */
@Composable
internal fun NewEmailPage(session: AdminSession) {
    var mailbox by remember { mutableStateOf<JSONObject?>(null) }
    var offersClients by remember { mutableStateOf(false) }
    val clientsOnly = session.query["clients"] == "1"
    val teamId = session.viewer.teamId
    val allowed = teamId.isNotEmpty() && (session.viewer.isOwnerOrAdmin || clientsOnly)
    val connected = mailbox

    val title = if (!allowed || connected == null) {
        session.adminText("settingsConnections.emailAddresses.title")
    } else if (offersClients || clientsOnly) {
        session.adminText("settingsConnections.emailAddresses.wizard.clientsTitle")
    } else {
        session.adminText("settingsConnections.emailAddresses.wizard.agentsTitle")
    }
    AdminScreen(session.page, title) {
        if (!allowed) {
            NessieEmptyState(
                if (session.viewer.isOwnerOrAdmin) {
                    session.adminText("settingsConnections.emailAddresses.chooseTeam")
                } else {
                    session.adminText("settingsConnections.emailAddresses.adminRequired")
                },
                icon = NessieIconName.Mail,
            )
        } else if (connected == null) {
            ConnectMailboxFlow(
                session, scope = "team", teamId = teamId, clientsOnly = clientsOnly,
                onCancel = { if (mailbox == null) session.back() },
                onConnected = { mailbox = it },
            )
        } else if (offersClients || clientsOnly) {
            NewEmailClients(session, connected, clientsOnly)
        } else {
            AppsProse(
                session.adminText(
                    "settingsConnections.emailAddresses.wizard.agentsLead",
                    "address" to connected.text("address"),
                ),
                muted = false,
            )
            AccountAgentsBlock(session, "mailbox:${connected.id}")
            AppsAction(
                session.adminText("settingsConnections.emailAddresses.wizard.continue"),
                variant = NessieButtonVariant.Primary,
            ) { offersClients = true }
        }
    }
}

@Composable
private fun NewEmailClients(session: AdminSession, mailbox: JSONObject, clientsOnly: Boolean) {
    val write = rememberAppsWrite(session)
    val address = mailbox.text("address")
    NessieSection {
        NessieListRow(
            if (clientsOnly) {
                session.adminText(
                    "settingsConnections.emailAddresses.wizard.restrictedClientsLead", "address" to address,
                )
            } else {
                session.adminText(
                    "settingsConnections.emailAddresses.wizard.clientsLead", "address" to address,
                )
            },
            subtitle = if (clientsOnly) {
                session.adminText("settingsConnections.emailAddresses.wizard.restrictedClientsReadOnly")
            } else {
                session.adminText("settingsConnections.emailAddresses.wizard.clientsReadOnly")
            },
            titleLines = 8, subtitleLines = 12,
        )
    }
    AppsFailure(write.failure)
    AppsAction(
        session.adminText("settingsConnections.emailAddresses.wizard.addToClients"),
        variant = NessieButtonVariant.Primary, disabled = write.busy,
    ) {
        val fallback = session.adminText("comms.accounts.enrollError")
        write.run(fallback) {
            val endpoint = try {
                session.post("/api/v1/comms/endpoints", appsBody("mailboxConnectionId" to mailbox.id))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                // The server's sentence is not for this screen: say what did not happen.
                throw IllegalStateException(error)
            }
            session.open("/comms/accounts/${segment(endpoint.id)}")
        }
    }
    AppsAction(
        session.adminText("settingsConnections.emailAddresses.wizard.notNow"), disabled = write.busy,
    ) {
        session.open(if (clientsOnly) "/comms/accounts" else "/admin/email-addresses")
    }
}

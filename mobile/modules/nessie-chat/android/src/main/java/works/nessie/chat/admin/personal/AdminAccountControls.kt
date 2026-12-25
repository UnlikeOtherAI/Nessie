package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** The controls of one account's own kind, plus sharing a private mailbox with the team. */
@Composable
internal fun AdminAccountControls(session: AdminSession, facts: AdminAccountFacts, home: AdminAccountHome) {
    var reviewPermissions by remember { mutableStateOf(false) }
    val gone = {
        session.open(
            adminPersonalPath(session, if (home == AdminAccountHome.Google) "google" else "accounts"))
    }

    if (facts.shareable) AdminAccountShare(session, facts) { reviewPermissions = true }
    when (facts.kind) {
        "comms" -> AdminAccountConnection(session, facts.recordId, reviewPermissions) {
            reviewPermissions = it
        }
        "tickets" -> AdminAccountTicketControls(session, facts.recordId, gone)
        "ai-plan" -> AdminAccountPlan(session, facts.recordId, gone)
        "mailbox" -> AdminAccountMailbox(
            session, facts.recordId, facts.account.obj("agents").optBoolean("canManage"), gone)
        "browser" -> AdminBrowserHome(session)
        "app" -> NessieSection {
            NessieListRow(
                session.adminText(
                    "settingsConnections.accountPage.open", "name" to facts.account.text("serviceName")),
                subtitle = session.adminText("settingsConnections.accountPage.connectedPersonal"),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                onClick = {
                    session.open("/admin/apps/${segment(facts.account.text("service"))}?tab=accounts")
                })
        }
    }
}

/** A project-board account: sign in again, or remove it. */
@Composable
private fun AdminAccountTicketControls(session: AdminSession, connectionId: String, gone: () -> Unit) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    var removing by remember { mutableStateOf(false) }

    AdminPersonalLoad(
        session, "admin-ticket-$connectionId", actions.version,
        load = { adminPersonalList(session, "$ADMIN_BOARD_PATH/connections") },
        failure = session.adminText("settingsConnections.accountPage.loadError"),
    ) { rows ->
        val row = rows.firstOrNull { it.id == connectionId && it.optBoolean("isOwnedByViewer") }
        if (row != null) {
            val provider = row.text("provider")
            AdminPersonalButtons {
                if (row.text("authMethod") == "oauth") {
                    NessieButton(
                        session.adminText("settingsConnections.projectTools.reconnect"),
                        {
                            if (host != null) {
                                actions.adminSave(
                                    session,
                                    failure = session.adminText(
                                        "settingsConnections.projectTools.connectError"),
                                ) { adminAuthorizeBoard(session, host, provider, connectionId) }
                            }
                        },
                        icon = NessieIconName.Refresh, isLoading = actions.busy != null)
                }
                NessieButton(
                    session.adminText("settingsConnections.projectTools.remove"), { removing = true },
                    destructive = true)
            }
            NessieConfirm(
                removing,
                session.adminText(
                    "settingsConnections.projectTools.removeTitle",
                    "provider" to adminBoardProviderName(provider)),
                session.adminText("settingsConnections.projectTools.remove"),
                session.adminText("common.cancel"),
                onConfirm = {
                    removing = false
                    actions.adminSave(
                        session,
                        failure = session.adminText("settingsConnections.projectTools.removeError"),
                        reload = false,
                    ) {
                        session.delete("$ADMIN_BOARD_PATH/connections/${segment(connectionId)}")
                        gone()
                    }
                },
                onDismiss = { removing = false },
                message = session.adminText("settingsConnections.projectTools.removeBody"),
            )
        }
    }
    AdminPersonalProblem(actions.error)
}

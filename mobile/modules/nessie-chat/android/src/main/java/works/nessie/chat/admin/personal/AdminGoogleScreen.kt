package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Gmail mailboxes a colleague is handing to the person, to accept or decline. */
@Composable
internal fun AdminGmailTransfers(session: AdminSession, accepted: () -> Unit) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    val failed = session.adminText("settingsConnections.mailboxTransfer.failed")
    val read = readPage("admin-gmail-transfers", actions.version) {
        session.get("/api/v1/comms/google/transfers").rows("transfers")
    }
    read.value.orEmpty().filter { it.optBoolean("incoming") }.forEach { row ->
        key(row.id) {
            NessiePageMargin {
                NessieNotice(
                    session.adminText(
                        "settingsConnections.mailboxTransfer.incoming", "address" to row.text("address")),
                ) {
                    NessieButtonRow {
                        NessieButton(
                            session.adminText("settingsConnections.mailboxTransfer.accept"),
                            {
                                if (host != null) {
                                    actions.adminSave(session, failure = failed) {
                                        val capabilities = AccountConnections.selfGrantable("google").map { it.id }
                                        if (adminAuthorizeConsent(
                                                session, host, "google", capabilities, transferId = row.id)
                                        ) {
                                            accepted()
                                        }
                                    }
                                }
                            },
                            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
                        NessieButton(session.adminText("settingsConnections.mailboxTransfer.decline"), {
                            actions.adminSave(session, failure = failed) {
                                session.post("/api/v1/comms/google/transfers/${segment(row.id)}/cancel")
                            }
                        })
                    }
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

private fun adminGoogleAccounts(data: JSONObject): List<JSONObject> =
    data.rows("accounts").filter { it.text("kind") == "comms" && it.text("service") == "google" }

/** `/settings/google`: the person's Google accounts, and the permission picker for connecting one. */
@Composable
internal fun AdminGoogleScreen(session: AdminSession) {
    val actions = rememberActions()
    var adding by remember { mutableStateOf(false) }

    AdminScreen(
        session.page, session.adminText("settingsConnections.googlePage.title"),
        onRefresh = { actions.refresh() },
    ) {
        AdminPersonalHint(session.adminText("settingsConnections.googlePage.description"))
        if (session.query["connected"] == "google") {
            NessiePageMargin {
                NessieNotice(
                    session.adminText("settingsConnections.page.googleConnected"), tone = NessieTone.Success)
            }
        }
        AdminGmailTransfers(session) { actions.refresh() }
        AdminPersonalLoad(
            session, "admin-google", actions.version,
            load = { adminGoogleAccounts(session.get("$ADMIN_ACCOUNTS_PATH?scope=me")) },
            failure = session.adminText("settingsConnections.page.accountListError"),
        ) { rows ->
            AdminPersonalButtons {
                NessieButton(
                    session.adminText("settingsConnections.googlePage.connect"), { adding = true },
                    icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary)
            }
            if (rows.isNotEmpty()) {
                NessieSection(title = session.adminText("settingsConnections.googlePage.accounts")) {
                    rows.forEach { account -> key(account.id) { AdminAccountRow(session, account) } }
                }
            }
        }
        AdminPersonalProblem(actions.error)
    }
    if (adding) {
        AccountCapabilityPicker(
            session.page, "google", actions = actions,
            onFinished = {
                adding = false
                actions.refresh()
            },
            onClose = { adding = false })
    }
}

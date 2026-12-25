package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The Gmail hand-over part: requests already in flight, else the form that starts one. */
@Composable
internal fun AdminAccountGoogleTransfer(session: AdminSession, facts: AdminAccountFacts, done: () -> Unit) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    val failed = session.adminText("settingsConnections.mailboxTransfer.failed")

    AdminPersonalLoad(
        session, "admin-transfer-requests-${facts.recordId}", actions.version,
        load = { session.get("/api/v1/comms/google/transfers").rows("transfers") },
        failure = failed,
    ) { all ->
        val rows = all.filter { it.text("sourceId") == facts.recordId }
        if (rows.isEmpty()) {
            AdminMailTransferForm(session, facts.recordId, gmail = true) { actions.refresh() }
        }
        rows.forEach { row ->
            key(row.id) {
                val incoming = row.optBoolean("incoming")
                val address = row.text("address")
                NessiePageMargin {
                    NessieNotice(
                        if (incoming) {
                            session.adminText(
                                "settingsConnections.mailboxTransfer.incoming", "address" to address)
                        } else {
                            session.adminText(
                                "settingsConnections.mailboxTransfer.waiting", "address" to address)
                        },
                    ) {
                        NessieButtonRow {
                            if (incoming) {
                                NessieButton(
                                    session.adminText("settingsConnections.mailboxTransfer.accept"),
                                    {
                                        if (host != null) {
                                            actions.adminSave(session, failure = failed) {
                                                val capabilities =
                                                    AccountConnections.selfGrantable("google").map { it.id }
                                                if (adminAuthorizeConsent(
                                                        session, host, "google", capabilities,
                                                        transferId = row.id)
                                                ) {
                                                    done()
                                                }
                                            }
                                        }
                                    },
                                    variant = NessieButtonVariant.Primary, enabled = actions.busy == null)
                            }
                            NessieButton(
                                if (incoming) {
                                    session.adminText("settingsConnections.mailboxTransfer.decline")
                                } else {
                                    session.adminText("settingsConnections.mailboxTransfer.cancelRequest")
                                },
                                {
                                    actions.adminSave(session, failure = failed) {
                                        session.post(
                                            "/api/v1/comms/google/transfers/${segment(row.id)}/cancel")
                                    }
                                },
                                enabled = actions.busy == null)
                        }
                    }
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

/** A password mailbox's "transfer" button and its sheet. */
@Composable
internal fun AdminAccountMailTransfer(
    session: AdminSession, connectionId: String, address: String, gmail: Boolean, transferred: () -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    AdminPersonalButtons {
        NessieButton(session.adminText("settingsConnections.mailboxTransfer.open"), { open = true })
    }
    NessieSheet(
        session.adminText("settingsConnections.mailboxTransfer.title", "address" to address),
        open, { open = false }, size = NessieSheetSize.Large,
    ) {
        AdminMailTransferForm(session, connectionId, gmail) {
            open = false
            transferred()
        }
    }
}

/** Who in the team takes over a private mailbox. */
@Composable
internal fun AdminMailTransferForm(
    session: AdminSession, connectionId: String, gmail: Boolean, transferred: () -> Unit,
) {
    val actions = rememberActions()
    var person by remember { mutableStateOf<String?>(null) }
    var choosing by remember { mutableStateOf(false) }
    val base = (if (gmail) "/api/v1/comms/google/" else "$ADMIN_MAILBOX_PATH/") + segment(connectionId)

    AdminPersonalHint(session.adminText("settingsConnections.mailboxTransfer.description"))
    AdminPersonalLoad(
        session, "admin-recipients-$connectionId", 0,
        load = { session.get("$base/transfer-recipients").rows("users") },
        failure = session.adminText("settingsConnections.mailboxTransfer.rosterError"),
    ) { users ->
        val title = session.adminText("settingsConnections.mailboxTransfer.to")
        val selected = users.firstOrNull { it.id == person }
        if (users.isEmpty()) {
            NessieEmptyState(session.adminText("settingsConnections.mailboxTransfer.empty"))
        } else {
            NessieSection {
                NessieListRow(
                    title,
                    subtitle = selected?.let { adminRecipientLabel(it) }
                        ?: session.adminText("settingsConnections.mailboxTransfer.search"),
                    accessory = NessieRowAccessory.Chevron, onClick = { choosing = true })
            }
            NessieSelectSheet(
                title, choosing, { choosing = false },
                users.map { NessieOption(it.id, adminRecipientLabel(it)) },
                session.adminText("settingsConnections.mailboxTransfer.empty"), person,
            ) { person = it }
        }
        if (selected != null) {
            AdminTransferConfirmation(session, selected, gmail, actions.busy != null) {
                actions.adminSave(
                    session, failure = session.adminText("settingsConnections.mailboxTransfer.failed"),
                    reload = false,
                ) {
                    session.post("$base/transfer", JSONObject().put("recipientUserId", selected.id))
                    transferred()
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

private fun adminRecipientLabel(user: JSONObject): String =
    listOf(user.text("displayName"), user.text("email")).filter { it.isNotEmpty() }.joinToString(" · ")

@Composable
private fun AdminTransferConfirmation(
    session: AdminSession, user: JSONObject, gmail: Boolean, busy: Boolean, transfer: () -> Unit,
) {
    val name = user.text("displayName").ifEmpty { user.text("email") }
    NessiePageMargin {
        NessieNotice(
            if (gmail) {
                session.adminText("settingsConnections.mailboxTransfer.googleConsequence", "name" to name)
            } else {
                session.adminText("settingsConnections.mailboxTransfer.consequence", "name" to name)
            },
            tone = NessieTone.Warning)
    }
    AdminPersonalButtons {
        NessieButton(
            when {
                busy -> session.adminText("settingsConnections.mailboxTransfer.transferring")
                gmail -> session.adminText("settingsConnections.mailboxTransfer.request")
                else -> session.adminText("settingsConnections.mailboxTransfer.transfer")
            },
            transfer, variant = NessieButtonVariant.Primary, isLoading = busy)
    }
}

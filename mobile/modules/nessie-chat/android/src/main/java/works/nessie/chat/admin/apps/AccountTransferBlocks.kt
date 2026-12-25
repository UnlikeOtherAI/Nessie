package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Google ownership offers on one account: answer them, or offer the mailbox to somebody. */
@Composable
internal fun AccountGoogleTransfers(session: AdminSession, sourceId: String, address: String) {
    val write = rememberAppsWrite(session)
    AppsRead(
        session, "transfers-$sourceId", { session.get("/api/v1/comms/google/transfers") },
        session.adminText("settingsConnections.mailboxTransfer.failed"),
    ) { data, reload ->
        val rows = data.rows("transfers").filter { it.text("sourceId") == sourceId }
        if (rows.isEmpty()) {
            AccountTransferForm(session, sourceId, gmail = true, address = address, onTransferred = reload)
        } else {
            AppsStack {
                rows.forEach { row ->
                    key(row.id) {
                        AccountTransferOffer(
                            session, row, write.busy,
                            onAccept = {
                                write.run(session.adminText("settingsConnections.mailboxTransfer.failed")) {
                                    val answer = session.post(
                                        "/api/v1/comms/connections/google/start",
                                        appsBody("mailboxTransferId" to row.id),
                                    )
                                    session.openExternal(answer.text("authorizeUrl"))
                                }
                            },
                            onDecline = {
                                write.run(session.adminText("settingsConnections.mailboxTransfer.failed")) {
                                    session.post("/api/v1/comms/google/transfers/${segment(row.id)}/cancel")
                                    reload()
                                }
                            },
                        )
                    }
                }
                AppsFailure(write.failure)
            }
        }
    }
}

@Composable
private fun AccountTransferOffer(
    session: AdminSession, row: JSONObject, busy: Boolean, onAccept: () -> Unit, onDecline: () -> Unit,
) {
    val incoming = row.optBoolean("incoming")
    val address = row.text("address")
    NessiePageMargin {
        NessieNotice(
            if (incoming) {
                session.adminText("settingsConnections.mailboxTransfer.incoming", "address" to address)
            } else {
                session.adminText("settingsConnections.mailboxTransfer.waiting", "address" to address)
            },
        )
    }
    if (incoming) {
        AppsAction(
            session.adminText("settingsConnections.mailboxTransfer.accept"),
            variant = NessieButtonVariant.Primary, disabled = busy, onClick = onAccept,
        )
    }
    AppsAction(
        if (incoming) session.adminText("settingsConnections.mailboxTransfer.decline")
        else session.adminText("settingsConnections.mailboxTransfer.cancelRequest"),
        disabled = busy, onClick = onDecline,
    )
}

/** Choosing a team member to own a private mailbox, with what follows said before it happens. */
@Composable
internal fun AccountTransferForm(
    session: AdminSession, sourceId: String, gmail: Boolean, address: String, onTransferred: () -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    var person by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)
    val root = if (gmail) "/api/v1/comms/google" else "/api/v1/comms/mailbox-connections"
    val base = "$root/${segment(sourceId)}"

    fun close() {
        if (write.busy) return
        open = false
        person = ""
        search = ""
        write.failure = null
    }
    fun transfer(recipient: String) {
        write.run(session.adminText("settingsConnections.mailboxTransfer.failed")) {
            try {
                session.post("$base/transfer", appsBody("recipientUserId" to recipient))
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                turn++
                throw error
            }
            open = false
            person = ""
            search = ""
            onTransferred()
        }
    }

    AppsAction(session.adminText("settingsConnections.mailboxTransfer.open")) { open = true }
    NessieSheet(
        session.adminText("settingsConnections.mailboxTransfer.title", "address" to address), open, ::close,
        size = NessieSheetSize.Large,
    ) {
        AppsProse(session.adminText("settingsConnections.mailboxTransfer.description"))
        AppsRead(
            session, "recipients-$sourceId-$turn", { session.get("$base/transfer-recipients") },
            session.adminText("settingsConnections.mailboxTransfer.rosterError"),
        ) { data, _ ->
            val users = data.rows("users")
            AppsStack {
                AccountRecipients(session, users, search, { search = it }, person) { person = it }
                users.firstOrNull { it.id == person }?.let { user ->
                    AccountTransferConfirm(session, user, gmail, write) { transfer(user.id) }
                }
            }
        }
        AppsAction(
            session.adminText("settingsConnections.mailboxTransfer.cancel"), disabled = write.busy,
            onClick = ::close,
        )
    }
}

@Composable
private fun AccountRecipients(
    session: AdminSession, users: List<JSONObject>, search: String, onSearch: (String) -> Unit, person: String,
    onPerson: (String) -> Unit,
) {
    if (users.isEmpty()) {
        NessieEmptyState(
            session.adminText("settingsConnections.mailboxTransfer.empty"), icon = NessieIconName.Users,
        )
        return
    }
    val needle = search.trim()
    val options = users.filter { user ->
        needle.isEmpty() || listOf(user.text("displayName"), user.text("email")).any {
            it.contains(needle, ignoreCase = true)
        }
    }
    NessiePageMargin {
        NessieSearchField(
            search, onSearch, placeholder = session.adminText("settingsConnections.mailboxTransfer.search"),
        )
    }
    if (options.isEmpty()) {
        AppsProse(session.adminText("settingsConnections.mailboxTransfer.empty"))
    } else {
        NessieSection(title = session.adminText("settingsConnections.mailboxTransfer.to")) {
            options.forEach { user ->
                key(user.id) {
                    NessieChoiceRow(
                        appsJoin(user.appsText("displayName"), user.appsText("email")), person == user.id,
                        { onPerson(user.id) },
                    )
                }
            }
        }
    }
}

@Composable
private fun AccountTransferConfirm(
    session: AdminSession, user: JSONObject, gmail: Boolean, write: AppsWrite, onTransfer: () -> Unit,
) {
    val name = user.appsText("displayName") ?: user.appsText("email")
    if (name == null) {
        NessiePageMargin {
            NessieNotice(
                session.adminText("settingsConnections.mailboxTransfer.recipientUnavailable"),
                tone = NessieTone.Danger,
            )
        }
        return
    }
    NessiePageMargin {
        NessieNotice(
            if (gmail) {
                session.adminText("settingsConnections.mailboxTransfer.googleConsequence", "name" to name)
            } else {
                session.adminText("settingsConnections.mailboxTransfer.consequence", "name" to name)
            },
            tone = NessieTone.Warning,
        )
    }
    AppsFailure(write.failure)
    AppsAction(
        when {
            write.busy -> session.adminText("settingsConnections.mailboxTransfer.transferring")
            gmail -> session.adminText("settingsConnections.mailboxTransfer.request")
            else -> session.adminText("settingsConnections.mailboxTransfer.transfer")
        },
        variant = NessieButtonVariant.Primary, disabled = write.busy, onClick = onTransfer,
    )
}

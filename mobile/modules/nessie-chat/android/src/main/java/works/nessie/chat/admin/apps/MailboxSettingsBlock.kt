package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** A connected IMAP mailbox: reading it, editing, testing, disconnecting and handing it on. */
@Composable
internal fun MailboxSettingsBlock(
    session: AdminSession, connectionId: String, canManage: Boolean, onGone: () -> Unit,
) {
    var editing by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    AppsRead(
        session, "mailbox-$connectionId-$turn", { session.get("/api/v1/comms/mailbox-connections") },
        session.adminText("settingsConnections.accountPage.loadError"),
    ) { data, _ ->
        data.rows("connections").firstOrNull { it.id == connectionId }?.let { row ->
            MailboxControls(session, connectionId, row, canManage, onGone) { editing = true }
        }
    }
    NessieSheet(
        session.adminText("mailConnections.edit.title"), editing, { editing = false },
        size = NessieSheetSize.Large,
    ) {
        MailboxEditForm(session, connectionId) {
            editing = false
            turn++
        }
    }
}

@Composable
private fun MailboxControls(
    session: AdminSession, connectionId: String, row: JSONObject, canManage: Boolean, onGone: () -> Unit,
    onEdit: () -> Unit,
) {
    var disconnecting by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    val disconnect = session.adminText("settingsConnections.mailboxAccountControls.disconnect")
    val address = row.text("address")

    AppsStack {
        NessiePageMargin {
            NessieNotice(
                session.adminText("settingsConnections.mailboxAccountControls.live", "address" to address),
            )
        }
        if (row.text("status") == "active") {
            NessieSection {
                NessieListRow(
                    session.adminText("settingsConnections.mailboxAccountControls.openMail"),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/mail/mailbox/${segment(connectionId)}") },
                )
            }
        }
        if (canManage) {
            AppsAction(session.adminText("mailConnections.edit.button"), onClick = onEdit)
            MailboxTest(session, connectionId)
            AppsFailure(write.failure)
            AppsAction(disconnect, destructive = true, disabled = write.busy) { disconnecting = true }
        }
        if (canManage && row.text("scope") == "user") {
            AccountTransferForm(session, connectionId, gmail = false, address = address, onTransferred = onGone)
        }
    }
    NessieConfirm(
        disconnecting,
        session.adminText(
            "settingsConnections.mailboxAccountControls.disconnectTitle", "name" to row.text("label"),
        ),
        confirmTitle = disconnect,
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            val fallback = session.adminText("settingsConnections.mailboxAccountControls.disconnectFailed")
            write.run(fallback) {
                try {
                    session.delete("/api/v1/comms/mailbox-connections/${segment(connectionId)}")
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    // The server's sentence is not for this screen: say what did not happen.
                    throw IllegalStateException(error)
                }
                onGone()
            }
        },
        onDismiss = { disconnecting = false },
        message = if (row.text("scope") == "team") {
            session.adminText("settingsConnections.mailboxAccountControls.teamDisconnect")
        } else {
            session.adminText("settingsConnections.mailboxAccountControls.userDisconnect")
        },
    )
}

@Composable
private fun MailboxTest(session: AdminSession, connectionId: String) {
    var testing by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var tested by remember { mutableStateOf<String?>(null) }
    val work = rememberCoroutineScope()
    AppsAction(
        if (testing) session.adminText("settingsConnections.mailboxAccountControls.testing")
        else session.adminText("settingsConnections.mailboxAccountControls.test"),
        disabled = testing,
    ) {
        testing = true
        failed = false
        tested = null
        work.launch {
            try {
                val answer =
                    session.post("/api/v1/comms/mailbox-connections/${segment(connectionId)}/test")
                tested = answer.appsText("detail")
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failed = true
            } finally {
                testing = false
            }
        }
    }
    if (failed) AppsFailure(session.adminText("settingsConnections.mailboxAccountControls.testFailed"))
    tested?.let { NessiePageMargin { NessieNotice(it) } }
}

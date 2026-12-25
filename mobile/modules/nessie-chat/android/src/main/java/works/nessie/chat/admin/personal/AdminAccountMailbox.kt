package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

internal const val ADMIN_MAILBOX_PATH = "/api/v1/comms/mailbox-connections"

/** A password mailbox: open it, edit and test its sign-in, hand it over or disconnect it. */
@Composable
internal fun AdminAccountMailbox(
    session: AdminSession, connectionId: String, canManage: Boolean, gone: () -> Unit,
) {
    val actions = rememberActions()
    AdminPersonalLoad(
        session, "admin-mailbox-$connectionId", actions.version,
        load = { session.get(ADMIN_MAILBOX_PATH) },
        failure = session.adminText("settingsConnections.accountPage.loadError"),
    ) { data ->
        val row = data.rows("connections").firstOrNull { it.id == connectionId }
        if (row != null) {
            val address = row.text("address")
            AdminPersonalHint(
                session.adminText("settingsConnections.mailboxAccountControls.live", "address" to address))
            if (row.text("status") == "active") {
                NessieSection {
                    NessieListRow(
                        session.adminText("settingsConnections.mailboxAccountControls.openMail"),
                        leading = NessieRowLeading.Icon(NessieIconName.Mail),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("/mail/mailbox/" + segment(connectionId)) })
                }
            }
            if (canManage) {
                var editing by remember { mutableStateOf(false) }
                var disconnecting by remember { mutableStateOf(false) }
                var tested by remember { mutableStateOf("") }
                val path = ADMIN_MAILBOX_PATH + "/" + segment(connectionId)
                AdminPersonalButtons {
                    NessieButton(
                        session.adminText("mailConnections.edit.button"), { editing = true },
                        icon = NessieIconName.Pencil)
                    NessieButton(
                        session.adminText("settingsConnections.mailboxAccountControls.test"),
                        {
                            tested = ""
                            actions.adminSave(
                                session, "test",
                                session.adminText("settingsConnections.mailboxAccountControls.testFailed"),
                                reload = false,
                            ) { tested = session.post("$path/test").text("detail") }
                        },
                        isLoading = actions.busy == "test")
                    NessieButton(
                        session.adminText("settingsConnections.mailboxAccountControls.disconnect"),
                        { disconnecting = true }, destructive = true)
                }
                if (tested.isNotEmpty()) NessiePageMargin { NessieNotice(tested) }
                NessieConfirm(
                    disconnecting,
                    session.adminText(
                        "settingsConnections.mailboxAccountControls.disconnectTitle",
                        "name" to row.text("label")),
                    session.adminText("settingsConnections.mailboxAccountControls.disconnect"),
                    session.adminText("common.cancel"),
                    onConfirm = {
                        disconnecting = false
                        actions.adminSave(
                            session,
                            failure = session.adminText(
                                "settingsConnections.mailboxAccountControls.disconnectFailed"),
                            reload = false,
                        ) {
                            session.delete(path)
                            gone()
                        }
                    },
                    onDismiss = { disconnecting = false },
                    message = if (row.text("scope") == "team") {
                        session.adminText("settingsConnections.mailboxAccountControls.teamDisconnect")
                    } else {
                        session.adminText("settingsConnections.mailboxAccountControls.userDisconnect")
                    },
                )
                NessieSheet(
                    session.adminText("mailConnections.edit.title"), editing, { editing = false },
                    size = NessieSheetSize.Large,
                ) {
                    AdminMailboxEditor(session, connectionId) {
                        editing = false
                        actions.refresh()
                    }
                }
                if (row.text("scope") == "user") {
                    AdminAccountMailTransfer(session, connectionId, address, gmail = false, transferred = gone)
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Edit a connected mailbox's name, servers and sign-in. */
@Composable
internal fun AdminMailboxEditor(session: AdminSession, connectionId: String, saved: () -> Unit) {
    AdminPersonalLoad(
        session, "admin-mailbox-editable-$connectionId", 0,
        load = { session.get(ADMIN_MAILBOX_PATH + "/" + segment(connectionId)) },
        failure = session.adminText("mailConnections.edit.loadFailed"),
    ) { stored -> AdminMailboxForm(session, stored, saved) }
}

@Composable
private fun AdminMailboxForm(session: AdminSession, stored: JSONObject, saved: () -> Unit) {
    val actions = rememberActions()
    var values by remember(stored.id) { mutableStateOf(AdminMailboxValues.of(stored)) }
    var problem by remember { mutableStateOf<String?>(null) }
    val note = adminMailboxLockNote(session, stored)
    val serversLocked = !stored.optBoolean("canChangeServers")

    fun save() {
        problem = adminMailboxProblem(session, stored, values)
        if (problem != null) return
        val changes = adminMailboxChanges(stored, values)
        if (changes.length() == 0) {
            saved()
            return
        }
        if ((changes.has("imapHost") || changes.has("smtpHost")) && !changes.has("password")) {
            problem = session.adminText("mailConnections.edit.passwordForServer")
            return
        }
        actions.submitRecovering("save", { adminMailboxFailure(session, it, stored) }) {
            session.patch(ADMIN_MAILBOX_PATH + "/" + segment(stored.id), changes)
            saved()
        }
    }

    NessieSectionHeader(stored.text("address"))
    AdminPersonalHint(session.adminText("mailConnections.edit.help"))
    if (note != null) NessiePageMargin { NessieNotice(note) }
    AdminMailboxText(session.adminText("mailConnections.setup.nameConnection"), values.label) {
        values = values.copy(label = it)
    }
    AdminMailboxServer(
        session, session.adminText("mailConnections.setup.incoming"), serversLocked, values.imapHost,
        values.imapPort, values.imapSecurity,
        host = { values = values.copy(imapHost = it) }, port = { values = values.copy(imapPort = it) },
        security = { values = values.copy(imapSecurity = it) })
    AdminMailboxServer(
        session, session.adminText("mailConnections.setup.outgoing"), serversLocked, values.smtpHost,
        values.smtpPort, values.smtpSecurity,
        host = { values = values.copy(smtpHost = it) }, port = { values = values.copy(smtpPort = it) },
        security = { values = values.copy(smtpSecurity = it) })
    AdminMailboxText(
        session.adminText("mailConnections.setup.username"), values.username,
        enabled = stored.optBoolean("canChangeUsername"),
    ) { values = values.copy(username = it) }
    AdminPersonalField(
        session.adminText("mailConnections.setup.password"),
        help = session.adminText("mailConnections.edit.encryptedOnly"),
    ) {
        NessieTextField(
            values.password, { values = values.copy(password = it) },
            session.adminText("mailConnections.edit.passwordKeep"), isSecure = true)
    }
    AdminPersonalProblem(problem ?: actions.error)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("common.save"), { save() }, variant = NessieButtonVariant.Primary,
            isLoading = actions.busy != null)
    }
}

@Composable
private fun AdminMailboxText(
    label: String, value: String, enabled: Boolean = true, change: (String) -> Unit,
) {
    AdminPersonalField(label) { NessieTextField(value, change, label, enabled = enabled) }
}

/** One leg of the connection: its server, port and transport. */
@Composable
private fun AdminMailboxServer(
    session: AdminSession, leg: String, locked: Boolean, hostValue: String, portValue: String,
    securityValue: String, host: (String) -> Unit, port: (String) -> Unit, security: (String) -> Unit,
) {
    AdminMailboxText(
        leg + " · " + session.adminText("mailConnections.setup.mailServer"), hostValue, !locked, host)
    AdminMailboxText(leg + " · " + session.adminText("mailConnections.setup.port"), portValue, !locked, port)
    val label = leg + " · " + session.adminText("mailConnections.setup.security")
    if (locked) {
        NessieValueRow(label, securityValue.uppercase())
    } else {
        AdminPersonalField(label) {
            NessieSegmentedControl(
                label, securityValue, security, listOf("tls", "starttls").map { NessieOption(it, it.uppercase()) })
        }
    }
}

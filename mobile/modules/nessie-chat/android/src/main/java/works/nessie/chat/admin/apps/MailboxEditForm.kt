package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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

/** Editing a mailbox sends only what changed: an untouched field is kept, an empty password too. */
@Composable
internal fun MailboxEditForm(session: AdminSession, connectionId: String, onClose: () -> Unit) {
    var stored by remember { mutableStateOf<JSONObject?>(null) }
    var values by remember { mutableStateOf(ConnectMailboxForm()) }
    var loadFailed by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val work = rememberCoroutineScope()
    val path = "/api/v1/comms/mailbox-connections/${segment(connectionId)}"

    LaunchedEffect(turn) {
        loadFailed = false
        try {
            val answer = session.get(path)
            values = ConnectMailboxForm(
                label = answer.text("label"), username = answer.text("username"),
                imapHost = answer.text("imapHost"), imapPort = answer.optInt("imapPort").toString(),
                imapSecurity = answer.text("imapSecurity"), smtpHost = answer.text("smtpHost"),
                smtpPort = answer.optInt("smtpPort").toString(), smtpSecurity = answer.text("smtpSecurity"),
            )
            stored = answer
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            loadFailed = true
        }
    }

    fun save(connection: JSONObject) {
        val problem = mailboxProblem(session, values, connection)
        if (problem != null) {
            failure = problem
            return
        }
        val body = mailboxChanges(values, connection)
        if (body.length() == 0) {
            onClose()
            return
        }
        if (!body.has("password") && (body.has("imapHost") || body.has("smtpHost"))) {
            failure = session.adminText("mailConnections.edit.passwordForServer")
            return
        }
        failure = null
        saving = true
        work.launch {
            try {
                session.patch(path, body)
                values = values.copy(password = "")
                onClose()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure = mailboxRefusal(session, error, connection)
            } finally {
                saving = false
            }
        }
    }

    AppsStack {
        val connection = stored
        if (loadFailed) {
            NessieErrorState(
                session.adminText("mailConnections.edit.loadFailed"), layout = NessieStateLayout.Inline,
                onRetry = { turn++ },
            )
        } else if (connection != null) {
            MailboxEditFields(session, connection, values) { values = it }
            AppsFailure(failure)
            AppsAction(
                if (saving) session.adminText("common.saving") else session.adminText("common.save"),
                variant = NessieButtonVariant.Primary, disabled = saving,
            ) { save(connection) }
        } else {
            NessieSpinner()
        }
    }
}

private fun mailboxLockNote(session: AdminSession, connection: JSONObject): String? {
    val servers = connection.optBoolean("canChangeServers")
    if (connection.optBoolean("clientsOnly")) {
        return if (servers) session.adminText("mailConnections.edit.usernameFixed")
        else session.adminText("mailConnections.edit.providerServers")
    }
    return if (servers && connection.optBoolean("canChangeUsername")) null
    else session.adminText("mailConnections.edit.serversLocked")
}

@Composable
private fun MailboxEditFields(
    session: AdminSession, connection: JSONObject, values: ConnectMailboxForm,
    onValues: (ConnectMailboxForm) -> Unit,
) {
    val locked = !connection.optBoolean("canChangeServers")
    NessieSection {
        NessieListRow(
            connection.text("address"), subtitle = session.adminText("mailConnections.edit.help"),
            subtitleLines = 8,
        )
    }
    mailboxLockNote(session, connection)?.let { NessiePageMargin { NessieNotice(it) } }
    NessiePageMargin {
        NessieFormField(session.adminText("mailConnections.setup.nameConnection")) {
            NessieTextField(values.label, { onValues(values.copy(label = it)) }, placeholder = "")
        }
    }
    MailServerFields(
        session, "imap", values.imapHost, { onValues(values.copy(imapHost = it)) },
        values.imapPort, { onValues(values.copy(imapPort = it)) },
        values.imapSecurity, { onValues(values.copy(imapSecurity = it)) },
        disabled = locked, automatic = false,
    )
    MailServerFields(
        session, "smtp", values.smtpHost, { onValues(values.copy(smtpHost = it)) },
        values.smtpPort, { onValues(values.copy(smtpPort = it)) },
        values.smtpSecurity, { onValues(values.copy(smtpSecurity = it)) },
        disabled = locked, automatic = false,
    )
    NessiePageMargin {
        NessieFormField(session.adminText("mailConnections.setup.username")) {
            NessieTextField(
                values.username, { onValues(values.copy(username = it)) }, placeholder = "",
                enabled = connection.optBoolean("canChangeUsername"), keyboardOptions = appsEmailKeyboard,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("mailConnections.setup.password"),
            help = session.adminText("mailConnections.edit.encryptedOnly"),
        ) {
            NessieTextField(
                values.password, { onValues(values.copy(password = it)) },
                placeholder = session.adminText("mailConnections.edit.passwordKeep"), isSecure = true,
                keyboardOptions = appsSecretKeyboard,
            )
        }
    }
}

private fun mailboxPort(value: String): Int? = value.trim().toIntOrNull()?.takeIf { it in 1..65_535 }

private fun mailboxMoved(typed: String, current: String): Boolean = !typed.trim().equals(current, ignoreCase = true)

/** An emptied server, or a port that is not one; a port may be empty only beside a server that moved. */
private fun mailboxProblem(session: AdminSession, values: ConnectMailboxForm, connection: JSONObject): String? {
    val imap = values.imapHost.trim()
    val smtp = values.smtpHost.trim()
    if (imap.isEmpty() || smtp.isEmpty()) return session.adminText("mailConnections.edit.serverRequired")
    val legs = listOf(
        mailboxMoved(imap, connection.text("imapHost")) to values.imapPort,
        mailboxMoved(smtp, connection.text("smtpHost")) to values.smtpPort,
    )
    val broken = legs.any { (moved, port) -> if (port.isBlank()) !moved else mailboxPort(port) == null }
    return if (broken) session.adminText("mailConnections.edit.invalidPort") else null
}

private fun mailboxChanges(values: ConnectMailboxForm, connection: JSONObject): JSONObject {
    val body = JSONObject()
    val address = connection.text("address")
    val label = values.label.trim().ifEmpty { address }
    val username = values.username.trim().ifEmpty { address }
    if (label != connection.text("label")) body.put("label", label)
    if (username != connection.text("username")) body.put("username", username)
    if (values.password.isNotEmpty()) body.put("password", values.password)
    listOf(
        Triple("imap", values.imapHost to values.imapPort, values.imapSecurity),
        Triple("smtp", values.smtpHost to values.smtpPort, values.smtpSecurity),
    ).forEach { (leg, typed, security) ->
        val host = typed.first.trim()
        if (host.isNotEmpty() && mailboxMoved(host, connection.text("${leg}Host"))) body.put("${leg}Host", host)
        val number = mailboxPort(typed.second)
        if (number != null && number != connection.optInt("${leg}Port")) body.put("${leg}Port", number)
        if (security.isNotEmpty() && security != connection.text("${leg}Security")) {
            body.put("${leg}Security", security)
        }
    }
    return body
}

private fun mailboxRefusal(session: AdminSession, error: Throwable, connection: JSONObject): String {
    val code = ConnectMailboxRules.errorCode(error)
    when (code) {
        "PASSWORD_REQUIRED" -> return session.adminText("mailConnections.edit.passwordRequired")
        "RATE_LIMITED" -> return session.adminText("mailConnections.edit.tooManyChecks")
        "NOT_PERMITTED" ->
            return mailboxLockNote(session, connection) ?: session.adminText("mailConnections.edit.failed")
        "CONNECTION_NOT_FOUND" -> return session.adminText("mailConnections.edit.changedMeanwhile")
    }
    ConnectMailboxRules.diagnosis(error)?.let { mailboxLegRefusal(session, it) }?.let { return it }
    return when (code) {
        "CREDENTIAL_REJECTED" -> session.adminText("mailConnections.edit.credentialsRejected")
        "INVALID_CERTIFICATE" -> session.adminText("mailConnections.setup.secureConnectionFailed")
        "SERVER_UNAVAILABLE" -> session.adminText("mailConnections.edit.serversFailed")
        else -> session.adminText("mailConnections.edit.failed")
    }
}

/** Two servers are on the form, so the sentence names the one that refused. */
private fun mailboxLegRefusal(session: AdminSession, diagnosis: JSONObject): String? {
    val imap = diagnosis.obj("imap")
    val smtp = diagnosis.obj("smtp")
    return when {
        ConnectMailboxRules.rejectedCredential(diagnosis) ->
            session.adminText("mailConnections.edit.credentialsRejected")
        imap.text("failure") == "insecure" || smtp.text("failure") == "insecure" ->
            session.adminText("mailConnections.setup.secureConnectionFailed")
        !imap.optBoolean("ok") && !smtp.optBoolean("ok") ->
            session.adminText("mailConnections.edit.serversFailed")
        !imap.optBoolean("ok") -> session.adminText("mailConnections.edit.incomingFailed")
        !smtp.optBoolean("ok") -> session.adminText("mailConnections.edit.outgoingFailed")
        else -> null
    }
}

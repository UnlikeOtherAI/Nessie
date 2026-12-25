package works.nessie.chat

import org.json.JSONObject

/** What the edit form holds; ports are strings because that is what a person types. */
internal data class AdminMailboxValues(
    val label: String, val username: String, val password: String,
    val imapHost: String, val imapPort: String, val imapSecurity: String,
    val smtpHost: String, val smtpPort: String, val smtpSecurity: String,
) {
    companion object {
        fun of(stored: JSONObject) = AdminMailboxValues(
            label = stored.text("label"), username = stored.text("username"), password = "",
            imapHost = stored.text("imapHost"), imapPort = stored.optInt("imapPort").toString(),
            imapSecurity = stored.text("imapSecurity"),
            smtpHost = stored.text("smtpHost"), smtpPort = stored.optInt("smtpPort").toString(),
            smtpSecurity = stored.text("smtpSecurity"),
        )
    }
}

private fun adminPort(raw: String): Int? = raw.trim().toIntOrNull()?.takeIf { it in 1..65_535 }

/** What the form cannot send as it stands, in words. */
internal fun adminMailboxProblem(session: AdminSession, stored: JSONObject, values: AdminMailboxValues): String? {
    if (values.imapHost.isBlank() || values.smtpHost.isBlank()) {
        return session.adminText("mailConnections.edit.serverRequired")
    }
    val legs = listOf(
        Triple(values.imapHost, stored.text("imapHost"), values.imapPort),
        Triple(values.smtpHost, stored.text("smtpHost"), values.smtpPort),
    )
    val bad = legs.any { (host, before, port) ->
        val moved = !host.trim().equals(before, ignoreCase = true)
        if (port.isBlank()) !moved else adminPort(port) == null
    }
    return if (bad) session.adminText("mailConnections.edit.invalidPort") else null
}

/** Only what the person changed: the route keeps what it is not given. */
internal fun adminMailboxChanges(stored: JSONObject, values: AdminMailboxValues): JSONObject {
    val changes = JSONObject()
    val address = stored.text("address")
    val label = values.label.trim().ifEmpty { address }
    val username = values.username.trim().ifEmpty { address }
    if (label != stored.text("label")) changes.put("label", label)
    if (username != stored.text("username")) changes.put("username", username)
    if (values.password.isNotEmpty()) changes.put("password", values.password)
    listOf("imapHost" to values.imapHost, "smtpHost" to values.smtpHost).forEach { (name, value) ->
        if (!value.trim().equals(stored.text(name), ignoreCase = true)) changes.put(name, value.trim())
    }
    listOf("imapPort" to values.imapPort, "smtpPort" to values.smtpPort).forEach { (name, value) ->
        val port = adminPort(value)
        if (port != null && port != stored.optInt(name)) changes.put(name, port)
    }
    listOf("imapSecurity" to values.imapSecurity, "smtpSecurity" to values.smtpSecurity).forEach { (name, value) ->
        if (value.isNotEmpty() && value != stored.text(name)) changes.put(name, value)
    }
    return changes
}

internal fun adminMailboxLockNote(session: AdminSession, stored: JSONObject): String? {
    if (stored.optBoolean("clientsOnly")) {
        return if (stored.optBoolean("canChangeServers")) {
            session.adminText("mailConnections.edit.usernameFixed")
        } else {
            session.adminText("mailConnections.edit.providerServers")
        }
    }
    val open = stored.optBoolean("canChangeServers") && stored.optBoolean("canChangeUsername")
    return if (open) null else session.adminText("mailConnections.edit.serversLocked")
}

/** Why the servers refused an edit, naming the side that did. */
internal fun adminMailboxFailure(session: AdminSession, error: Exception, stored: JSONObject): String {
    val code = error.serverCode.uppercase()
    when (code) {
        "PASSWORD_REQUIRED" -> return session.adminText("mailConnections.edit.passwordRequired")
        "RATE_LIMITED" -> return session.adminText("mailConnections.edit.tooManyChecks")
        "NOT_PERMITTED" ->
            return adminMailboxLockNote(session, stored) ?: session.adminText("mailConnections.edit.failed")
        "CONNECTION_NOT_FOUND" -> return session.adminText("mailConnections.edit.changedMeanwhile")
    }
    val details = (error as? PageFailure)?.details
    val imap = details?.optJSONObject("imap")
    val smtp = details?.optJSONObject("smtp")
    if (imap != null && smtp != null) {
        val failures = listOf(imap.text("failure"), smtp.text("failure"))
        val imapOk = imap.optBoolean("ok")
        val smtpOk = smtp.optBoolean("ok")
        if ("credential_rejected" in failures) {
            return session.adminText("mailConnections.edit.credentialsRejected")
        }
        if ("insecure" in failures) return session.adminText("mailConnections.setup.secureConnectionFailed")
        if (!imapOk && !smtpOk) return session.adminText("mailConnections.edit.serversFailed")
        if (!imapOk) return session.adminText("mailConnections.edit.incomingFailed")
        if (!smtpOk) return session.adminText("mailConnections.edit.outgoingFailed")
    }
    return when (code) {
        "CREDENTIAL_REJECTED" -> session.adminText("mailConnections.edit.credentialsRejected")
        "INVALID_CERTIFICATE" -> session.adminText("mailConnections.setup.secureConnectionFailed")
        "SERVER_UNAVAILABLE" -> session.adminText("mailConnections.edit.serversFailed")
        else -> session.adminText("mailConnections.edit.failed")
    }
}

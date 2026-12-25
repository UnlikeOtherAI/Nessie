package works.nessie.chat

import java.text.NumberFormat
import org.json.JSONObject

/** Which screen of the one address-first mailbox connection a person is on. */
internal enum class ConnectMailboxStep {
    Start, Existing, Confirmation, Password, Server, Leg, Manual, SharedCredential,
}

/** What a person has typed. Ports and transports start empty: an empty field is never sent. */
internal data class ConnectMailboxForm(
    val address: String = "", val label: String = "", val password: String = "", val server: String = "",
    val username: String = "", val imapHost: String = "", val imapPort: String = "",
    val imapSecurity: String = "", val smtpHost: String = "", val smtpPort: String = "",
    val smtpSecurity: String = "",
) {
    val trimmedAddress: String get() = address.trim()
}

/** The server's discovery and refusal answers turned into the next screen and the sentence shown. */
internal object ConnectMailboxRules {
    private val address = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

    fun usableAddress(value: String): Boolean = address.matches(value.trim())

    fun isGmail(value: String): Boolean {
        val lowered = value.lowercase()
        return lowered.endsWith("@gmail.com") || lowered.endsWith("@googlemail.com")
    }

    fun hasTrustedSettings(result: JSONObject): Boolean = result.optJSONObject("trustedImapSmtp") != null

    fun oauthProvider(result: JSONObject, scope: String): String? {
        val provider = result.text("provider")
        val authentication = result.obj("authentication")
        if ((scope != "user" && provider != "google") || authentication.text("strategy") != "oauth2" ||
            !authentication.optBoolean("available")
        ) {
            return null
        }
        return provider.takeIf { it == "google" || it == "microsoft" }
    }

    fun nextStep(result: JSONObject, scope: String, clientsOnly: Boolean): ConnectMailboxStep {
        if (!clientsOnly && result.optJSONObject("existingConnection") != null) return ConnectMailboxStep.Existing
        if (result.obj("ui").optBoolean("requiresProviderConfirmation")) return ConnectMailboxStep.Confirmation
        if (!clientsOnly && oauthProvider(result, scope) != null) return ConnectMailboxStep.Start
        val oauth = result.obj("authentication").text("strategy") == "oauth2"
        if (oauth || result.obj("ui").optBoolean("requiresAdvancedSettings")) {
            return ConnectMailboxStep.SharedCredential
        }
        return ConnectMailboxStep.Password
    }

    fun rejectedCredential(diagnosis: JSONObject): Boolean =
        diagnosis.obj("imap").text("failure") == "credential_rejected" ||
            diagnosis.obj("smtp").text("failure") == "credential_rejected"

    /** The one leg still missing, or nothing when both or neither resolved. */
    fun failingLeg(diagnosis: JSONObject): String? {
        val imap = diagnosis.obj("imap").optBoolean("ok")
        if (imap == diagnosis.obj("smtp").optBoolean("ok")) return null
        return if (imap) "smtp" else "imap"
    }

    fun stepAfterFailure(current: ConnectMailboxStep, diagnosis: JSONObject?): ConnectMailboxStep {
        if (diagnosis == null) {
            return if (current == ConnectMailboxStep.Manual) ConnectMailboxStep.Manual else ConnectMailboxStep.Server
        }
        if (rejectedCredential(diagnosis)) return current
        if (failingLeg(diagnosis) != null && current != ConnectMailboxStep.Leg) return ConnectMailboxStep.Leg
        if (current == ConnectMailboxStep.Password) return ConnectMailboxStep.Server
        return ConnectMailboxStep.Manual
    }

    fun diagnosis(error: Throwable): JSONObject? {
        val details = (error as? PageFailure)?.details ?: return null
        if (details.obj("imap").appsBool("ok") == null || details.obj("smtp").appsBool("ok") == null) return null
        return details
    }

    fun errorCode(error: Throwable): String? = error.appsCode.trim().uppercase()
        .replace(Regex("[^A-Z0-9_]+"), "_").trim('_').take(64).ifEmpty { null }

    fun connectFailureMessage(
        session: AdminSession, error: Throwable, diagnosis: JSONObject?, fallback: String,
    ): String {
        val nothing = listOf("unreachable", "no_candidate")
        if (diagnosis != null && listOf("imap", "smtp").all {
                !diagnosis.obj(it).optBoolean("ok") && diagnosis.obj(it).text("failure") in nothing
            }
        ) {
            return session.adminText("mailConnections.setup.noServerFound")
        }
        return errorMessage(session, error, fallback)
    }

    fun errorMessage(session: AdminSession, error: Throwable, fallback: String): String =
        when (errorCode(error).orEmpty()) {
            "INVALID_EMAIL_ADDRESS" -> session.adminText("mailConnections.setup.validEmail")
            "ADDRESS_TAKEN", "ALREADY_CONNECTED" -> session.adminText("mailConnections.setup.existing")
            "CREDENTIAL_REJECTED", "AUTH_FAILED" ->
                session.adminText("mailConnections.setup.credentialsRejected")
            "APP_PASSWORD_REQUIRED", "APPLICATION_PASSWORD_REQUIRED" ->
                session.adminText("mailConnections.setup.appPasswordRequired")
            "TEST_FAILED" -> session.adminText("mailConnections.setup.testFailed")
            "OAUTH_CANCELLED", "OAUTH_CANCELED", "AUTHORIZATION_CANCELLED", "USER_CANCELLED" ->
                session.adminText("mailConnections.setup.connectionCancelled")
            "ACCESS_DENIED", "CONSENT_DENIED", "CONSENT_REQUIRED", "SCOPES_DENIED" ->
                session.adminText("mailConnections.setup.consentRequired")
            "ADMIN_BLOCKED", "ADMIN_CONSENT_REQUIRED", "APP_BLOCKED", "TENANT_POLICY_BLOCKED" ->
                session.adminText("mailConnections.setup.adminBlocked")
            else -> serviceMessage(session, errorCode(error).orEmpty(), fallback)
        }

    private fun serviceMessage(session: AdminSession, code: String, fallback: String): String = when (code) {
        "PROVIDER_UNAVAILABLE", "PROVIDER_OUTAGE", "RATE_LIMITED", "TOO_MANY_REQUESTS" ->
            session.adminText("mailConnections.setup.providerUnavailable")
        "SERVER_UNAVAILABLE", "CONNECTION_FAILED" ->
            session.adminText("mailConnections.setup.serverConnectionFailed")
        "INVALID_CERTIFICATE", "TLS_FAILED", "INSECURE_CONNECTION" ->
            session.adminText("mailConnections.setup.secureConnectionFailed")
        "DISCOVERY_EXHAUSTED", "DISCOVERY_FAILED" -> session.adminText("mailConnections.setup.discoveryFailed")
        "PROVIDER_NOT_CONFIGURED" -> session.adminText("mailConnections.setup.providerNotConfigured")
        "NOT_IMPLEMENTED" -> session.adminText("mailConnections.setup.providerNotReady")
        "PUBLIC_ORIGIN_NOT_CONFIGURED" ->
            session.adminText("mailConnections.setup.publicOriginNotConfigured")
        else -> fallback
    }

    fun unavailableMessage(session: AdminSession, result: JSONObject): String =
        when (result.obj("authentication").text("unavailableReason")) {
            "not_configured" -> session.adminText("mailConnections.setup.providerNotConfigured")
            "not_supported" -> session.adminText("mailConnections.setup.providerNotSupported")
            else -> session.adminText(
                "mailConnections.setup.secureCredentialNeeded",
                "provider" to result.obj("ui").text("providerName"),
            )
        }

    fun methodLabel(session: AdminSession, type: String): String = when (type) {
        "gmail_api" -> "Gmail"
        "microsoft_graph" -> "Microsoft 365"
        "jmap" -> "JMAP"
        "imap_smtp" -> session.adminText("mailConnections.setup.mailServer")
        else -> session.adminText("mailConnections.setup.email")
    }

    fun appPasswordAccount(result: JSONObject): String =
        if (result.text("provider") == "apple") "Apple Account"
        else "${result.obj("ui").text("providerName")} account"

    /** Only pages verified against the provider's own documentation. */
    fun appPasswordPage(result: JSONObject): String? = mapOf(
        "apple" to "https://account.apple.com",
        "fastmail" to "https://app.fastmail.com/settings/security",
        "google" to "https://myaccount.google.com/apppasswords",
        "yahoo" to "https://login.yahoo.com/account/security",
        "zoho" to "https://accounts.zoho.com",
    )[result.text("provider")]

    /** What support needs: the code, the domain and the server's own confidence. Never a full address. */
    fun technicalDetails(session: AdminSession, typed: String, code: String?, result: JSONObject?): List<String> {
        val lines = mutableListOf<String>()
        if (code != null) {
            lines.add(session.adminText("mailConnections.setup.errorCodeLine", "code" to code))
        }
        var domain = result?.appsText("domain")
        val at = typed.lastIndexOf('@')
        if (domain == null && at > 0) domain = typed.substring(at + 1).lowercase()
        if (!domain.isNullOrEmpty()) {
            lines.add(session.adminText("mailConnections.setup.domainLine", "domain" to domain))
        }
        if (result == null) return lines
        lines.add(
            session.adminText(
                "mailConnections.setup.configurationConfidenceLine",
                "percent" to percent(session, result.optDouble("configurationConfidence", 0.0)),
            ),
        )
        lines.add(
            session.adminText(
                "mailConnections.setup.credentialTrustLine",
                "percent" to percent(session, result.optDouble("credentialDestinationTrust", 0.0)),
            ),
        )
        lines.add(
            session.adminText("mailConnections.setup.evidenceLine", "evidence" to evidence(session, result)),
        )
        return lines
    }

    private fun percent(session: AdminSession, value: Double): String =
        NumberFormat.getPercentInstance(session.page.copy.locale)
            .apply { maximumFractionDigits = 0 }
            .format(value.coerceIn(0.0, 1.0))

    private fun evidence(session: AdminSession, result: JSONObject): String {
        val entries = result.rows("evidence")
        if (entries.isEmpty()) return session.adminText("mailConnections.setup.noEvidence")
        return entries.joinToString(", ") { entry ->
            val trusted = if (entry.optBoolean("trustedForCredentials")) {
                " · " + session.adminText("mailConnections.setup.trusted")
            } else {
                ""
            }
            session.adminText(
                "mailConnections.setup.evidenceEntry",
                "source" to entry.text("source"),
                "score" to NumberFormat.getNumberInstance(session.page.copy.locale)
                    .format(entry.optDouble("score", 0.0)),
                "trusted" to trusted,
            )
        }
    }
}

package works.nessie.chat

import org.json.JSONObject

/** One leg of a mailbox connection: `imap` reads the mail, `smtp` sends it. */
internal enum class MailboxLeg(val wire: String) {
    IMAP("imap"), SMTP("smtp");

    /** The leg this one is not. */
    val other: MailboxLeg get() = if (this == IMAP) SMTP else IMAP

    /** How a provider's own documentation names the ports of this leg. */
    val scheme: String get() = wire.uppercase()
}

/** One setting of one leg of a mailbox: its server, its port or its transport. */
internal enum class MailboxPart { Host, Port, Security }

/**
 * What the person stated by hand for a mailbox (`FormValues` in the web's
 * `mailbox-connection-form-values.ts`). A port and a transport start empty: empty is "work it out",
 * because the route uses a field it is sent exactly as given.
 */
internal data class MailboxManualValues(
    val label: String = "",
    val imapHost: String = "",
    val imapPort: String = "",
    val imapSecurity: String = "",
    val smtpHost: String = "",
    val smtpPort: String = "",
    val smtpSecurity: String = "",
    val username: String = "",
    /** One hostname for both legs: the second rung of the ladder. */
    val server: String = "",
) {
    fun text(leg: MailboxLeg, part: MailboxPart): String = when (part) {
        MailboxPart.Host -> if (leg == MailboxLeg.IMAP) imapHost else smtpHost
        MailboxPart.Port -> if (leg == MailboxLeg.IMAP) imapPort else smtpPort
        MailboxPart.Security -> if (leg == MailboxLeg.IMAP) imapSecurity else smtpSecurity
    }

    fun set(leg: MailboxLeg, part: MailboxPart, value: String): MailboxManualValues = when (part) {
        MailboxPart.Host -> if (leg == MailboxLeg.IMAP) copy(imapHost = value) else copy(smtpHost = value)
        MailboxPart.Port -> if (leg == MailboxLeg.IMAP) copy(imapPort = value) else copy(smtpPort = value)
        MailboxPart.Security -> if (leg == MailboxLeg.IMAP) copy(imapSecurity = value) else copy(smtpSecurity = value)
    }
}

/** The steps after an address, each asking strictly more than the last (`MailboxOnboardingStep` on the web). */
internal sealed interface MailboxStep {
    /** The password: the server finds the endpoints with it. */
    data object Password : MailboxStep

    /** One mail server, when the address and the password were not enough. */
    data object Server : MailboxStep

    /** The one leg still missing, when the other resolved. */
    data class Leg(val leg: MailboxLeg) : MailboxStep

    /** Every setting, typed by hand. */
    data object Manual : MailboxStep

    /** The provider's own sign-in cannot be used here, so only settings typed by hand can go on. */
    data object Unavailable : MailboxStep
}

/** The server's verdict on each leg, the `details` of a refused connect (`MailboxConnectionDiagnosisSchema`). */
internal class MailboxDiagnosis(val imap: Leg, val smtp: Leg) {
    class Leg(val resolved: Boolean, val failure: String, val host: String, val port: Int?)

    fun leg(leg: MailboxLeg): Leg = if (leg == MailboxLeg.IMAP) imap else smtp

    /** The one leg still missing, or null when both or neither resolved. */
    val failing: MailboxLeg?
        get() = when {
            imap.resolved == smtp.resolved -> null
            imap.resolved -> MailboxLeg.SMTP
            else -> MailboxLeg.IMAP
        }

    /** The credential is the problem, not the endpoints: no other screen would help. */
    val credentialRejected: Boolean
        get() = imap.failure == "credential_rejected" || smtp.failure == "credential_rejected"

    /** Neither leg found a server to talk to: nothing answered, so nothing was found. */
    val foundNoServer: Boolean
        get() = listOf(imap, smtp).all {
            !it.resolved && (it.failure == "unreachable" || it.failure == "no_candidate")
        }

    companion object {
        /** Null unless both legs say whether they resolved: any other shape is no verdict. */
        fun read(value: JSONObject?): MailboxDiagnosis? {
            val imap = value?.optJSONObject("imap") ?: return null
            val smtp = value.optJSONObject("smtp") ?: return null
            if (imap.opt("ok") !is Boolean || smtp.opt("ok") !is Boolean) return null
            return MailboxDiagnosis(leg(imap), leg(smtp))
        }

        private fun leg(value: JSONObject): Leg {
            val port = value.optInt("port").takeIf { it in 1..65_535 }
            return Leg(value.optBoolean("ok"), value.text("failure"), value.text("host"), port)
        }
    }
}

private val mailboxAddress = Regex("""^[^\s@]+@[^\s@]+\.[^\s@]+$""")

/** Syntactic only: an address that may be looked up, not a claim that it exists. */
internal fun mailboxUsableAddress(value: String): Boolean = mailboxAddress.containsMatchIn(value)

/** A port the server should honour, or nothing at all: never a placeholder. */
internal fun mailboxStatedPort(text: String): Int? = text.trim().toIntOrNull()?.takeIf { it in 1..65_535 }

/**
 * Where a refused connect goes next (`nextStepAfterConnectFailure`): a step never repeats itself, and each
 * rung asks for no more than it needs.
 */
internal fun mailboxStepAfterFailure(current: MailboxStep, diagnosis: MailboxDiagnosis?): MailboxStep {
    // Without a verdict there is nothing to reason from: the screen that can say anything is the better guess.
    diagnosis ?: return if (current == MailboxStep.Manual) MailboxStep.Manual else MailboxStep.Server
    if (diagnosis.credentialRejected) return current
    val failing = diagnosis.failing
    if (failing != null && current != MailboxStep.Leg(failing)) return MailboxStep.Leg(failing)
    return if (current == MailboxStep.Password) MailboxStep.Server else MailboxStep.Manual
}

private val notCode = Regex("""[^A-Z0-9_]+""")
private val codeEdge = Regex("""^_+|_+$""")

/** The code a person may quote to support: upper-cased, punctuation folded to `_`, and length-capped. */
internal fun mailboxErrorCode(raw: String): String =
    raw.trim().uppercase().replace(notCode, "_").replace(codeEdge, "").take(64)

/** The form's own word for each refusal code (`mailboxErrorMessage` on the web). */
private val mailboxSentences = mapOf(
    "ADDRESS_TAKEN" to "existing", "ADMIN_BLOCKED" to "adminBlocked", "ADMIN_CONSENT_REQUIRED" to "adminBlocked",
    "APP_BLOCKED" to "adminBlocked", "APP_PASSWORD_REQUIRED" to "appPasswordRequired",
    "APPLICATION_PASSWORD_REQUIRED" to "appPasswordRequired", "AUTH_FAILED" to "credentialsRejected",
    "AUTHORIZATION_CANCELLED" to "connectionCancelled", "CONNECTION_FAILED" to "serverConnectionFailed",
    "CONSENT_DENIED" to "consentRequired", "CONSENT_REQUIRED" to "consentRequired",
    "CREDENTIAL_REJECTED" to "credentialsRejected", "DISCOVERY_EXHAUSTED" to "discoveryFailed",
    "DISCOVERY_FAILED" to "discoveryFailed", "INVALID_CERTIFICATE" to "secureConnectionFailed",
    "INVALID_EMAIL_ADDRESS" to "validEmail", "NOT_IMPLEMENTED" to "providerNotReady",
    "OAUTH_CANCELLED" to "connectionCancelled", "OAUTH_CANCELED" to "connectionCancelled",
    "PROVIDER_NOT_CONFIGURED" to "providerNotConfigured", "PROVIDER_OUTAGE" to "providerUnavailable",
    "PROVIDER_UNAVAILABLE" to "providerUnavailable", "PUBLIC_ORIGIN_NOT_CONFIGURED" to "publicOriginNotConfigured",
    "RATE_LIMITED" to "providerUnavailable", "SCOPES_DENIED" to "consentRequired",
    "SERVER_UNAVAILABLE" to "serverConnectionFailed", "TENANT_POLICY_BLOCKED" to "adminBlocked",
    "TEST_FAILED" to "testFailed", "TLS_FAILED" to "secureConnectionFailed", "TOO_MANY_REQUESTS" to
        "providerUnavailable",
    "USER_CANCELLED" to "connectionCancelled", "INSECURE_CONNECTION" to "secureConnectionFailed",
    "ALREADY_CONNECTED" to "existing",
)

/** The sentence for a refused mailbox request, by its code. Anything else says the fallback. */
internal fun PageSession.mailboxFailureText(failure: Exception, fallback: String): String {
    val code = mailboxErrorCode((failure as? PageFailure)?.detail?.optString("code").orEmpty())
    return mailboxSentences[code]?.let { mailboxWord(it) } ?: fallback
}

/** The sentence for a refused connect: the per-leg verdict is more exact than the code. */
internal fun PageSession.mailboxConnectFailureText(
    failure: Exception, diagnosis: MailboxDiagnosis?, fallback: String,
): String = if (diagnosis?.foundNoServer == true) mailboxWord("noServerFound")
else mailboxFailureText(failure, fallback)

/**
 * What the person has told us, and nothing more (`connectPayload` on the web). Every step posts through
 * here, and what separates them is only which fields are filled in: an empty field is left out, because the
 * route takes a field it is sent as an instruction. `trusted` is the configuration the lookup vouched for;
 * it is a complete answer on the password step, and only there.
 */
internal fun mailboxPayload(
    step: MailboxStep, email: String, password: String, values: MailboxManualValues,
    diagnosis: MailboxDiagnosis?, trusted: JSONObject?,
): JSONObject {
    val named = values.label.trim()
    val body = JSONObject().put("scope", "user").put("teamId", JSONObject.NULL).put("address", email)
        .put("label", named.ifEmpty { email }).put("password", password)
    val local = email.substringBefore('@')
    if (step == MailboxStep.Password && trusted != null) {
        for (leg in MailboxLeg.entries) {
            val settings = trusted.obj(leg.wire)
            body.put(leg.wire + "Host", settings.text("host")).put(leg.wire + "Port", settings.optInt("port"))
                .put(leg.wire + "Security", settings.text("security"))
        }
        return body.put("username", if (trusted.text("username") == "local_part") local else email)
    }
    values.username.trim().takeIf(String::isNotEmpty)?.let { body.put("username", it) }
    when (step) {
        MailboxStep.Manual -> for (leg in MailboxLeg.entries) {
            body.put(leg.wire + "Host", values.text(leg, MailboxPart.Host).trim())
            mailboxStatedPort(values.text(leg, MailboxPart.Port))?.let { body.put(leg.wire + "Port", it) }
            values.text(leg, MailboxPart.Security).takeIf(String::isNotEmpty)
                ?.let { body.put(leg.wire + "Security", it) }
        }
        is MailboxStep.Leg -> {
            val fixing = step.leg
            body.put(fixing.wire + "Host", values.text(fixing, MailboxPart.Host).trim())
            mailboxStatedPort(values.text(fixing, MailboxPart.Port))?.let { body.put(fixing.wire + "Port", it) }
            // The leg that already resolved is pinned, so it is not swept again.
            val working = diagnosis?.leg(fixing.other)
            working?.host?.takeIf(String::isNotEmpty)?.let { body.put(fixing.other.wire + "Host", it) }
            working?.port?.let { body.put(fixing.other.wire + "Port", it) }
        }
        MailboxStep.Server -> body.put("server", values.server.trim())
        MailboxStep.Password, MailboxStep.Unavailable -> Unit
    }
    return body
}

/**
 * Where a person issues an app-specific password, for the providers whose page was checked. One with no
 * page here offers no link: guidance with a wrong link is a worse failure than guidance with none.
 */
internal val mailboxAppPasswordPages = mapOf(
    "apple" to "https://account.apple.com", "fastmail" to "https://app.fastmail.com/settings/security",
    "google" to "https://myaccount.google.com/apppasswords", "yahoo" to "https://login.yahoo.com/account/security",
    "zoho" to "https://accounts.zoho.com",
)

/** The mailbox form's own words (`mailConnections.setup.*` on the web). */
internal fun PageSession.mailboxWord(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("ClientsAccounts", "mailSetup.setup.$key", *values)

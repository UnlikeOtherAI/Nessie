package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** Who wrote to Nessie Support, beside their conversation in our Inbox
 *  (docs/standards/nessie-support.md): a Nessie customer, so an internal contact, with the team and
 *  company they wrote from and what came with the report. Mirrors NessieSupportReporterFacts.tsx and
 *  ClientsInboxSupport.swift; their email is the address listed under it, so it is not repeated. */
@Composable
internal fun InboxSupportFacts(session: PageSession, reporter: JSONObject?) {
    if (reporter == null) return
    val provenance = reporter.optJSONObject("provenance")
    val sentWith = listOfNotNull(
        provenance?.text("agentName")?.takeIf(String::isNotEmpty)
            ?.let { session.inbox("nessieSupport.agent", "agent" to it) },
        provenance?.text("appVersion")?.takeIf(String::isNotEmpty)
            ?.let { session.inbox("nessieSupport.build", "build" to it) },
    ).joinToString(" · ")
    val device = provenance?.text("device")?.takeIf(String::isNotEmpty)?.let(InboxSupportDevice::name)
    val rows = listOfNotNull(
        reporter.text("teamName").takeIf(String::isNotEmpty)
            ?.let { session.inbox("nessieSupport.team") to it },
        reporter.text("organizationName").takeIf(String::isNotEmpty)
            ?.let { session.inbox("nessieSupport.company") to it },
        sentWith.takeIf(String::isNotEmpty)?.let { session.inbox("nessieSupport.sentWith") to it },
        device?.let { session.inbox("nessieSupport.device") to it },
    )
    if (rows.isEmpty()) return
    NessieSection(title = session.inbox("nessieSupport.title") + " · " + session.inbox("nessieSupport.internal")) {
        rows.forEach { (label, value) -> NessieValueRow(label, value) }
    }
}

/** The web's describeSessionDevice for the one fact the reporter card needs: a user agent
 *  reads as "Chrome on Windows PC". Mirrors ClientsSupportDevice. */
internal object InboxSupportDevice {
    fun name(userAgent: String): String = browserName(userAgent) + " on " + deviceName(userAgent)

    private fun browserName(userAgent: String): String = when {
        Regex("""Edg(?:A|iOS)?\/""").containsMatchIn(userAgent) -> "Microsoft Edge"
        "SamsungBrowser/" in userAgent -> "Samsung Internet"
        Regex("""(?:OPR|Opera)\/""").containsMatchIn(userAgent) -> "Opera"
        Regex("""(?:FxiOS|Firefox)\/""").containsMatchIn(userAgent) -> "Firefox"
        Regex("""(?:CriOS|Chrome)\/""").containsMatchIn(userAgent) -> "Chrome"
        Regex("""Version\/[^ ]+.*Safari\/""").containsMatchIn(userAgent) -> "Safari"
        else -> "Web browser"
    }

    private fun deviceName(userAgent: String): String = when {
        "iPad" in userAgent -> "iPad"
        "iPhone" in userAgent -> "iPhone"
        "Android" in userAgent -> if ("Mobile" in userAgent) "Android phone" else "Android tablet"
        "Macintosh" in userAgent || "Mac OS X" in userAgent -> "Mac"
        "Windows" in userAgent -> "Windows PC"
        "Linux" in userAgent -> "Linux computer"
        else -> "Unknown device"
    }
}

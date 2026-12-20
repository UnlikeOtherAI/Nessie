package works.nessie.chat

import java.net.URI
import java.net.URLEncoder
import java.text.DateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

private val linkId = Regex("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")

internal fun messageLink(
    entry: String, organization: String, team: String, channel: String, thread: String, root: String, message: String,
): String? {
    if (entry.isBlank() || organization.isBlank() || team.isBlank()) return null
    val target = runCatching { URI(entry) }.getOrNull() ?: return null
    if (target.scheme !in setOf("https", "http") || target.host.isNullOrBlank() || target.rawUserInfo != null ||
        !target.path.endsWith("/login")) return null
    if (!listOf(channel, thread, root.ifEmpty { message }, message).all(linkId::matches)) return null
    val room = "/channels/$channel/threads/$thread" + if (root.isEmpty()) "" else "/replies/$root"
    fun encode(value: String) = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
    val base = entry.substringBefore('#').substringBefore('?')
    return "$base?org=" + encode(organization) + "&team=" + encode(team) + "&chat=" + encode("$room?message=$message")
}

internal fun transcriptDay(date: Date, locale: Locale, zone: TimeZone): String =
    DateFormat.getDateInstance(DateFormat.MEDIUM, locale).apply { timeZone = zone }.format(date)

package works.nessie.chat

import java.net.URI
import java.net.URLDecoder

internal data class MailLink(val to: String, val subject: String, val body: String)

/** Read only the visible recipient, subject and body. Never import delivery headers or hidden copies. */
internal fun mailLink(raw: String): MailLink? {
    if (raw.length > 8192 || !raw.startsWith("mailto:", ignoreCase = true)) return null
    return runCatching {
        val uri = URI(raw)
        require(uri.isOpaque && uri.rawFragment == null)
        fun decode(value: String) = URLDecoder.decode(value.replace("+", "%2B"), "UTF-8")
        val target = uri.rawSchemeSpecificPart
        val recipients = decode(target.substringBefore('?')).split(',').map { it.trim() }
        require(recipients.all { address ->
            address.length in 3..320 && address.count { it == '@' } == 1 &&
                !address.startsWith('@') && !address.endsWith('@') &&
                address.none { it.isISOControl() || it.isWhitespace() || it in "<>;/\\" }
        })
        val fields = target.substringAfter('?', "").split('&')
        fun field(name: String) = fields.firstOrNull { it.substringBefore('=').equals(name, true) }
            ?.substringAfter('=', "")?.let(::decode).orEmpty()
        val subject = field("subject")
        require(subject.none(Char::isISOControl))
        MailLink(recipients.joinToString(", "), subject, field("body"))
    }.getOrNull()
}

internal fun splitQuotedMail(text: String): Pair<String, String?> {
    val lines = text.lines()
    val start = lines.indexOfFirst { line ->
        val trimmed = line.trim()
        trimmed.startsWith('>') || trimmed.startsWith("________________________________") ||
            trimmed.startsWith("-----Original Message-----") ||
            (trimmed.startsWith("On ") && trimmed.endsWith("wrote:"))
    }
    if (start <= 0) return text to null
    val original = lines.take(start).joinToString("\n").trim()
    if (original.isEmpty()) return text to null
    return original to lines.drop(start).joinToString("\n").trim()
}

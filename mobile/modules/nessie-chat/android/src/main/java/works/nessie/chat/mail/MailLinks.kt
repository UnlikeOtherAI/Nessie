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

private fun dividesQuote(line: String) =
    line.startsWith("_".repeat(32)) || line.length > 10 && line.startsWith("-----") && line.endsWith("-----")

/** Folds only what is a quote to the end. An answer written between quoted lines stays in full view. */
internal fun splitQuotedMail(text: String): Pair<String, String?> {
    val lines = text.lines()
    val bare = lines.map(String::trim)
    val divider = bare.indexOfFirst(::dividesQuote)
    val last = bare.indexOfLast { it.isNotEmpty() && !it.startsWith('>') }
    val start = when {
        divider >= 0 -> divider
        // The line above a quote that names its writer belongs to it.
        last >= 0 && bare.drop(last + 1).any { it.startsWith('>') } -> if (bare[last].endsWith(':')) last else last + 1
        else -> return text to null
    }
    val answer = lines.take(start).joinToString("\n").trim()
    val quote = lines.drop(start).joinToString("\n").trim()
    return if (answer.isEmpty() || quote.isEmpty()) text to null else answer to quote
}

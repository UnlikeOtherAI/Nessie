package works.nessie.chat

import androidx.compose.ui.text.style.TextAlign
import works.nessie.ui.NessieParagraph
import works.nessie.ui.NessieParagraphFormat
import works.nessie.ui.NessieRichRun

internal val newsletterParagraphs = NessieParagraphFormat(
    decode = { html -> newsletterLines(parseEmail(html, links = true, canCompose = true)) },
    encode = ::newsletterHtml,
    completeLink = ::newsletterLinkAddress,
)

internal fun newsletterLines(blocks: List<EmailBlock>) = blocks.map { block ->
    val runs = block.runs
    val blank = runs.size == 1 && runs.first().text == "\n"
    NessieParagraph(if (blank) emptyList() else runs, block.alignment)
}

private val whole = Regex("""^(https?://|mailto:|tel:)\S+$""", RegexOption.IGNORE_CASE)
private val scheme = Regex("""^[a-z][a-z0-9+.-]*:""", RegexOption.IGNORE_CASE)
private val mailbox = Regex("""^[^@/]+@[^@/]+\.[^@/]+$""")
private val host = Regex("""^[^/]+\.[^/]+""")

/**
 * What a person types is rarely the whole address: "acme.com" is a web address they did not finish
 * and "hello@acme.com" a mail one. Any other scheme is refused, not completed. The web's rule.
 */
internal fun newsletterLinkAddress(typed: String): String? {
    val value = typed.trim()
    return when {
        value.isEmpty() || value.any(Char::isWhitespace) -> null
        whole.matches(value) -> value
        scheme.containsMatchIn(value) -> null
        mailbox.matches(value) -> "mailto:$value"
        host.containsMatchIn(value) -> "https://$value"
        else -> null
    }
}

private val listPrefix = Regex("""^(?:• |❯ |\d+\. )""")

private fun String.escaped() = replace("&", "&amp;").replace("<", "&lt;")
    .replace(">", "&gt;").replace("\"", "&quot;")

private fun NessieRichRun.markup(skip: Int): String {
    var part = text.drop(skip).escaped()
    if (part.isEmpty()) return ""
    if (bold) part = "<strong>$part</strong>"
    if (italic) part = "<em>$part</em>"
    if (underline) part = "<u>$part</u>"
    if (strike) part = "<s>$part</s>"
    val link = target?.let(::newsletterLinkAddress)
    if (link != null) part = "<a href=\"${link.escaped()}\">$part</a>"
    return part
}

/** Serialize the same restricted paragraph vocabulary as the native iOS editor. */
internal fun newsletterHtml(paragraphs: List<NessieParagraph>) = buildString {
    var list: String? = null
    for (paragraph in paragraphs) {
        val line = paragraph.runs.joinToString("") { it.text }
        val prefix = listPrefix.find(line)?.value.orEmpty()
        val next = when (prefix) {
            "• " -> "ul"
            "", "❯ " -> null
            else -> "ol"
        }
        if (next != list) {
            if (list != null) append("</$list>")
            if (next != null) append("<$next>")
            list = next
        }
        val tag = when {
            list != null -> "li"
            prefix == "❯ " -> "blockquote"
            else -> "p"
        }
        val align = when (paragraph.alignment) {
            TextAlign.Center -> "center"
            TextAlign.Right -> "right"
            TextAlign.Left -> "left"
            else -> null
        }
        append("<$tag")
        if (align != null && tag == "p") append(" style=\"text-align:$align\"")
        append(">")
        var skip = prefix.length
        if (line.length == skip) append("<br>")
        for (run in paragraph.runs) {
            append(run.markup(skip))
            skip = (skip - run.text.length).coerceAtLeast(0)
        }
        append("</$tag>")
    }
    if (list != null) append("</$list>")
}

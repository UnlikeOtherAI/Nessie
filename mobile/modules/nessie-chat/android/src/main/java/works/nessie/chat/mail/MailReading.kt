package works.nessie.chat

import android.graphics.Typeface
import android.text.Html
import android.text.style.BulletSpan
import android.text.style.RelativeSizeSpan
import android.text.style.StyleSpan
import android.text.style.URLSpan
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** Decode text in process. Never request trackers, stylesheets, fonts or image URLs from mail. */
private val startBody = Regex("""<body(?:\s[^>]*)?>""", RegexOption.IGNORE_CASE)
private val endBody = Regex("""</body\s*>""", RegexOption.IGNORE_CASE)

internal fun mailBodyMarkup(html: String): String {
    val start = startBody.find(html)?.range?.last?.plus(1) ?: 0
    val end = endBody.find(html, start)?.range?.first ?: html.length
    return html.substring(start, end)
}

internal data class MailParagraph(
    val text: String, val heading: Boolean, val strong: Boolean, val links: List<Pair<String, String>>,
)

internal fun readMailParagraphs(html: String): List<MailParagraph> {
    val document = Html.fromHtml(mailBodyMarkup(html), Html.FROM_HTML_MODE_COMPACT)
    val plain = document.toString()
    val result = mutableListOf<MailParagraph>()
    val links = mutableSetOf<String>()
    var start = 0
    while (start < plain.length) {
        val end = plain.indexOf('\n', start).takeIf { it >= 0 } ?: plain.length
        val line = plain.substring(start, end).replace('\uFFFC', ' ').trim()
        if (end > start) {
            val targets = document.getSpans(start, end, URLSpan::class.java).mapNotNull { anchor ->
                val url = anchor.url.orEmpty()
                if (cardExternalUrl(url) == null && mailLink(url) == null) return@mapNotNull null
                if (!links.add(url)) return@mapNotNull null
                val label = plain.substring(document.getSpanStart(anchor), document.getSpanEnd(anchor))
                    .replace('\uFFFC', ' ').trim()
                label to url
            }
            val heading = document.getSpans(start, end, RelativeSizeSpan::class.java).any { it.sizeChange > 1f }
            val strong = document.getSpans(start, end, StyleSpan::class.java).any {
                it.style and Typeface.BOLD != 0 && document.getSpanStart(it) <= start && document.getSpanEnd(it) >= end
            }
            val bullet = document.getSpans(start, end, BulletSpan::class.java).isNotEmpty()
            if (line.isNotEmpty() || targets.isNotEmpty()) {
                result.add(MailParagraph(if (bullet) "• $line" else line, heading, strong, targets))
            }
        }
        start = end + 1
    }
    return result
}

@Composable
internal fun MailReading(
    session: PageSession, html: String, allowNavigation: Boolean = true, onCompose: ((MailLink) -> Unit)? = null,
) {
    val handler = LocalUriHandler.current
    val actions = rememberActions()
    val body = readPage(html, actions.version) {
        withContext(Dispatchers.Default) { readMailParagraphs(html) }
    }
    if (body.failed) NessieErrorState(session.copy("Try again"), onRetry = actions::refresh)
    if (body.loading && body.value == null) NessieSpinner(label = session.copy("Loading…"))
    body.value.orEmpty().forEach { part ->
        if (part.text.isNotEmpty()) NessieText(part.text, role = when {
            part.heading -> NessieTextRole.Heading
            part.strong -> NessieTextRole.BodyStrong
            else -> NessieTextRole.Body
        }, isHeading = part.heading, selectable = true)
        part.links.forEach { (label, url) ->
            val address = mailLink(url)
            if (address != null) {
                if (allowNavigation && onCompose != null) {
                    NessieListRow(label.ifBlank { address.to }, subtitle = address.to.takeIf { label != it },
                        titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE, onClick = { onCompose(address) })
                } else NessieText(address.to, selectable = true)
            } else if (allowNavigation) NessieListRow(label.ifBlank { url }, subtitle = url.takeIf { label.isNotBlank() && label != url },
                titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE, onClick = {
                    if (session.active()) actions.submit("link", session.copy("Try again")) { handler.openUri(url) }
                })
            else NessieText(url, role = NessieTextRole.Footnote, selectable = true)
        }
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
internal fun PlainMailReading(session: PageSession, text: String) {
    val (primary, quoted) = remember(text) { splitQuotedMail(text) }
    var expanded by remember(text) { mutableStateOf(false) }
    NessieText(primary, selectable = true)
    if (quoted != null) {
        PageButton(session.copy(if (expanded) "Hide quoted text" else "Show quoted text")) { expanded = !expanded }
        if (expanded) NessieText(quoted, role = NessieTextRole.Footnote, selectable = true)
    }
}

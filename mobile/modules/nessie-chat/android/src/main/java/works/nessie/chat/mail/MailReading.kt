package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import works.nessie.ui.*

private val startBody = Regex("""<body(?:\s[^>]*)?>""", RegexOption.IGNORE_CASE)
private val endBody = Regex("""</body\s*>""", RegexOption.IGNORE_CASE)

internal fun mailBodyMarkup(html: String): String {
    val start = startBody.find(html)?.range?.last?.plus(1) ?: 0
    val end = endBody.find(html, start)?.range?.first ?: html.length
    return html.substring(start, end)
}

private val parkedSrc = Regex("""(<img\b[^>]*?\s)data-blocked-src(?=\s*=)""", RegexOption.IGNORE_CASE)
private val remoteImage = Regex(
    """\b(?:data-blocked-src|src|srcset|background)\s*=\s*["']?\s*(?:https?://|//)""",
    RegexOption.IGNORE_CASE,
)

@Composable
internal fun MailReading(
    session: PageSession, html: String, messageId: String, blocked: Boolean, onCompose: ((MailLink) -> Unit)?,
) {
    val handler = LocalUriHandler.current
    val actions = rememberActions()
    var reveal by remember(session, messageId, html) { mutableStateOf(false) }
    val dark = NessieTheme.palette.isDark
    var light by remember(session.route.owner, messageId, html) { mutableStateOf(false) }
    if (dark) {
        NessieIconButton(if (light) NessieIconName.Moon else NessieIconName.Sun,
            session.copy("Toggle light paper"), { light = !light })
    }
    if (!reveal && (blocked || remoteImage.containsMatchIn(html))) {
        PageNote(session.mail("mail.remoteImagesBlocked"))
        PageButton(session.mail("mail.loadImages")) { reveal = true }
    }
    val document = remember(html, reveal) {
        val styled = html.replace("type=\"text/x-nessie-email\"", "type=\"text/css\"", ignoreCase = true)
        if (reveal) parkedSrc.replace(styled, "$1src") else styled
    }
    NessieHTMLPreview(document, allowRemoteImages = reveal, darkPaper = dark && !light, onLink = { url ->
        val address = mailLink(url)
        if (session.active()) {
            if (address != null) onCompose?.invoke(address)
            else cardExternalUrl(url)?.let { target ->
                actions.submit("link", session.copy("Try again")) { handler.openUri(target) }
            }
        }
    })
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

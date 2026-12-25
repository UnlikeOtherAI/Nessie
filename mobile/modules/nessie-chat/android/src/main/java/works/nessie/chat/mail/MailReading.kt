package works.nessie.chat

import android.content.Intent
import android.net.Uri
import android.text.SpannableString
import android.text.style.URLSpan
import android.text.util.Linkify
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

private val startBody = Regex("""<body(?:\s[^>]*)?>""", RegexOption.IGNORE_CASE)
private val endBody = Regex("""</body\s*>""", RegexOption.IGNORE_CASE)

internal fun mailBodyMarkup(html: String): String {
    val start = startBody.find(html)?.range?.last?.plus(1) ?: 0
    val end = endBody.find(html, start)?.range?.first ?: html.length
    return html.substring(start, end)
}

private val remoteImage = Regex(
    """\b(?:data-blocked-src|src|srcset|background)\s*=\s*["']?\s*(?:https?://|//)""",
    RegexOption.IGNORE_CASE,
)
private val dialNumber = Regex("""\+?[0-9][0-9 ()\-.]{2,40}""")

internal fun mailDialNumber(value: String): String? = if (value.startsWith("tel:", ignoreCase = true)) {
    value.substring(4).takeIf(dialNumber::matches)
} else null

internal fun mailReadingTarget(value: String, compose: Boolean): String? = value.takeIf {
    cardExternalUrl(it) != null || mailDialNumber(it) != null || (compose && mailLink(it) != null)
}

@Composable
internal fun MailLinks(
    session: PageSession, compose: ((MailLink) -> Unit)?, body: @Composable ((String) -> Unit) -> Unit,
) {
    val actions = rememberActions()
    val context = LocalContext.current
    body { url ->
        if (session.active()) {
            val address = mailLink(url)
            val number = mailDialNumber(url)
            when {
                address != null -> compose?.invoke(address)
                number != null -> actions.submit("dial", session.copy("Try again")) {
                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null)))
                }
                else -> cardExternalUrl(url)?.let { target ->
                    session.follow(target)
                }
            }
        }
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

/** Remote pictures tell the sender the email was opened. The person's own, [trusted] email has nobody to tell. */
@Composable
internal fun MailReading(
    session: PageSession, html: String, messageId: String, blocked: Boolean, onCompose: ((MailLink) -> Unit)?,
    trusted: Boolean = false,
) {
    var asked by remember(session, messageId, html) { mutableStateOf(false) }
    val reveal = asked || trusted
    val dark = NessieTheme.palette.isDark
    var light by remember(session.route.owner, messageId, html) { mutableStateOf(false) }
    if (dark) {
        NessieIconButton(if (light) NessieIconName.Moon else NessieIconName.Sun,
            session.mail(if (light) "mail.darkContrast" else "mail.lightPaper"), { light = !light })
    }
    if (!reveal && (blocked || remoteImage.containsMatchIn(html))) {
        NessieNotice(session.mail("mail.remoteImagesBlocked"), tone = NessieTone.Neutral) {
            NessieLink(session.mail("mail.loadImages"), { asked = true })
        }
    }
    MailLinks(session, onCompose) { open ->
        val palette = if (dark && light) NessieThemes.light.content else NessieTheme.palette
        CompositionLocalProvider(LocalNessiePalette provides palette) {
            NativeEmailBody(session, html, reveal = reveal, canCompose = onCompose != null, onLink = open)
        }
    }
}

@Suppress("DEPRECATION") // These flags also support our minimum Android version.
private fun plainMailRuns(text: String, compose: Boolean): List<NessieRichRun> {
    val marked = SpannableString(text)
    val kinds = Linkify.WEB_URLS or Linkify.PHONE_NUMBERS or (if (compose) Linkify.EMAIL_ADDRESSES else 0)
    Linkify.addLinks(marked, kinds)
    return buildList {
        var next = 0
        marked.getSpans(0, marked.length, URLSpan::class.java).sortedBy(marked::getSpanStart).forEach { span ->
            val start = marked.getSpanStart(span)
            val end = marked.getSpanEnd(span)
            if (start >= next && end > start) {
                if (next < start) add(NessieRichRun(text.substring(next, start)))
                add(NessieRichRun(text.substring(start, end), target = mailReadingTarget(span.url, compose)))
                next = end
            }
        }
        if (next < text.length) add(NessieRichRun(text.substring(next)))
    }
}

@Composable
internal fun PlainMailReading(session: PageSession, text: String, onCompose: ((MailLink) -> Unit)?) {
    val (primary, quoted) = remember(text) { splitQuotedMail(text) }
    var expanded by remember(text) { mutableStateOf(false) }
    val compose = onCompose != null
    MailLinks(session, onCompose) { open ->
        NessieRichText(remember(primary, compose) { plainMailRuns(primary, compose) }, selectable = true, onLink = open)
        if (quoted != null) {
            NessieLink(session.copy(if (expanded) "Hide quoted text" else "Show quoted text"), { expanded = !expanded })
            if (expanded) NessieRichText(remember(quoted, compose) { plainMailRuns(quoted, compose) },
                role = NessieTextRole.Footnote, selectable = true, onLink = open)
        }
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject

private const val BLOCK_TAGS = "!doctype|html|head|body|style|table|tbody|thead|tfoot|tr|td|th|div"
private const val CONTENT_TAGS = "p|br|span|a|img|ul|ol|li|h[1-6]|blockquote|hr|center|font|section|article|header|footer"
private val htmlTag = Regex("<(?:$BLOCK_TAGS|$CONTENT_TAGS)\\b[^>]*>", RegexOption.IGNORE_CASE)
private val unclosedTag = Regex("(?:^|\\s)<(?:$BLOCK_TAGS)\\b\\s+[a-z-]+\\s*=", RegexOption.IGNORE_CASE)
private val entities = listOf("&nbsp;" to " ", "&lt;" to "<", "&gt;" to ">", "&quot;" to "\"", "&#39;" to "'",
    "&apos;" to "'", "&hellip;" to "…", "&ndash;" to "–", "&mdash;" to "—", "&rsquo;" to "’", "&lsquo;" to "‘",
    "&rdquo;" to "”", "&ldquo;" to "“", "&amp;" to "&")
private val plainSteps = listOf(
    Regex("<(style|head|script)\\b[^>]*>[\\s\\S]*?(?:</\\1>|$)", RegexOption.IGNORE_CASE) to " ",
    Regex("<!--[\\s\\S]*?(?:-->|$)") to "",
    Regex("<\\s*br\\s*/?\\s*>", RegexOption.IGNORE_CASE) to "\n",
    Regex("<\\s*/\\s*(?:p|div|tr|li|h[1-6]|blockquote)\\s*>", RegexOption.IGNORE_CASE) to "\n",
    Regex("<\\s*/\\s*(?:td|th)\\s*>", RegexOption.IGNORE_CASE) to " ",
    Regex("<[^>]*>?") to " ",
)

/** The web's `comms-email-body` rules: whether a stored body is HTML, and the words in it. */
internal fun isCommsEmailHtml(body: String) =
    "text/x-nessie-email" in body || htmlTag.containsMatchIn(body) || unclosedTag.containsMatchIn(body)

internal fun commsEmailPlainText(body: String): String {
    if (!isCommsEmailHtml(body)) return body
    var text = plainSteps.fold(body) { value, (pattern, replacement) -> pattern.replace(value, replacement) }
    for ((entity, value) in entities) text = text.replace(entity, value, ignoreCase = true)
    return text.replace(Regex("[ \\t]{2,}"), " ").replace(Regex("[ \\t]*\\n[ \\t]*"), "\n")
        .replace(Regex("\\n{3,}"), "\n\n").trim()
}

/** One HTML email body, drawn natively. Remote pictures stay blocked until the person loads them. */
@Composable
internal fun InboxEmailBody(session: PageSession, identity: String, html: String, alwaysLoad: Boolean = false) {
    if (alwaysLoad) MailLinks(session, null) { open ->
        NativeEmailBody(session, html, reveal = true, onLink = open)
    } else MailReading(session, html, identity, blocked = false, onCompose = null)
}

/** What a person reads for a customer the server could not name (`provider-names.ts`). */
internal fun PageSession.customerName(label: String, provider: String): String = label.trim().ifEmpty {
    when (provider) {
        "web", "facebook", "instagram" -> inbox("providers.customer.$provider")
        else -> inbox("queue.unknownCustomer")
    }
}

internal fun PageSession.languageName(tag: String): String =
    if (tag == "und") inbox("translation.unknownLanguage")
    else java.util.Locale.forLanguageTag(tag).getDisplayName(copy.locale).ifEmpty { tag }

internal fun baseLanguage(tag: String) = tag.substringBefore('-').lowercase()

/** The provider of the stream a message travelled on, or of the conversation. */
internal fun streamProvider(conversation: JSONObject, message: JSONObject): String =
    conversation.rows("streams").firstOrNull { it.id == message.text("streamId") }?.text("provider")
        ?: conversation.text("provider")

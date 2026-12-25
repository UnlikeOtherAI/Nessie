package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

private val braces = Regex("""\{\{([^{}]*)\}\}""")
private val mergeKey = Regex("""[a-z][a-z0-9_]{0,39}""")
private fun bodyLimit(channel: String) = when (channel) { "email" -> 20_000; "whatsapp" -> 1_024; else -> 1_600 }

/** The rich editor writes `{{first_name}}` with its underscore escaped; a field goes out with its one spelling. */
internal fun normalizeOutreachTokens(text: String): String = braces.replace(text) { match ->
    val key = match.groupValues[1].replace("\\_", "_").replace("\\*", "*").trim()
    if (mergeKey.matches(key)) "{{$key}}" else match.value
}

/** Braces that no recipient's value can fill, so the message would leave with them in it. */
internal fun malformedOutreachTokens(text: String): List<String> = braces.findAll(normalizeOutreachTokens(text))
    .filter { !mergeKey.matches(it.groupValues[1].trim()) }.map { it.value }.distinct().toList()

/** Whether the words may be saved for this channel. */
internal fun outreachMessageFits(body: String, subject: String, channel: String) =
    body.length <= bodyLimit(channel) && malformedOutreachTokens("$body\n$subject").isEmpty()

/** How long the message is against what its channel takes, and why it cannot be saved. */
@Composable
internal fun OutreachMessageNote(session: PageSession, body: String, subject: String, channel: String) {
    val bad = malformedOutreachTokens("$body\n$subject")
    if (bad.isNotEmpty()) NessiePageMargin {
        NessieNotice(outreachCopy(session, "r.message.braces", "tokens" to bad.joinToString(", "),
            "field" to "{{first_name}}"), tone = NessieTone.Danger)
    }
    PageNote(outreachCopy(session, "r.message.bodyHelp", "used" to body.length, "limit" to bodyLimit(channel),
        "field" to "{{first_name}}"))
}

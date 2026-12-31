package works.nessie.chat

import android.text.Html
import org.json.JSONArray
import org.json.JSONObject

private val mailAddressPattern = Regex(
    """^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?""" +
        """(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$""",
    RegexOption.IGNORE_CASE,
)

internal fun validMailAddress(value: String): Boolean = value.length in 3..320 && mailAddressPattern.matches(value)

/** The address of `Name <address>`, or the text itself. */
internal fun mailAddress(raw: String): String {
    val start = raw.lastIndexOf('<')
    val end = raw.lastIndexOf('>')
    return (if (start in 0 until end) raw.substring(start + 1, end) else raw).trim()
}

/** The name of `"Name" <address>`, or an empty text. */
internal fun mailAddressName(raw: String): String {
    val start = raw.lastIndexOf('<')
    return if (start > 0) raw.substring(0, start).trim().trim('"', '\'') else ""
}

/** What stands between the separators, as typed. A comma inside a quoted name does not separate. */
internal fun mailRecipientParts(value: String): List<String> {
    val quotes = value.count { it == '"' } % 2 == 0
    val parts = mutableListOf(StringBuilder())
    var quoted = false
    for (letter in value) {
        if (letter == '"' && quotes) quoted = !quoted
        if (!quoted && letter in ",;\n") parts += StringBuilder() else parts.last().append(letter)
    }
    return parts.map(StringBuilder::toString)
}

internal fun recipients(value: String): List<String> =
    mailRecipientParts(value).map(::mailAddress).filter(String::isNotBlank)

/** Finished recipients. What is typed next stands after the last separator. */
internal fun mailRecipientText(addresses: List<String>): String = addresses.joinToString("") { "$it, " }

/** Each entry of an answer is one person, so a comma in a name never makes two of them. */
internal fun JSONArray?.mailAddresses(): List<String> = (0 until (this?.length() ?: 0)).mapNotNull { index ->
    when (val item = this?.opt(index)) {
        is String -> item
        is JSONObject -> item.text("email").ifEmpty { item.text("address") }
        else -> null
    }
}.map(::mailAddress).filter(String::isNotBlank)

internal fun JSONArray?.mailRecipients(): String = mailAddresses().joinToString(", ")

internal data class MailReplyPeople(val to: List<String>, val cc: List<String>) {
    val count get() = to.size + cc.size
}

/**
 * Who a reply goes to: everyone `Reply-To` names, else the sender. A `Reply-To` that names only this mailbox asks for
 * nothing. A person answering their own message writes to its recipients again.
 */
internal fun mailReplyPeople(
    sender: String, replyTo: String, to: List<String>, cc: List<String>, own: String, all: Boolean,
): MailReplyPeople {
    val self = own.trim().lowercase()
    val seen = mutableSetOf(self)
    fun unique(values: List<String>) =
        values.map { mailAddress(it).lowercase() }.filter { validMailAddress(it) && seen.add(it) }
    fun namesOthers(values: List<String>) = values.any { mailAddress(it).lowercase() != self }
    val asked = mailRecipientParts(replyTo).filter(String::isNotBlank)
    val answered = if (namesOthers(asked)) asked else listOf(sender)
    val people = unique(answered)
    if (!all) return MailReplyPeople(if (namesOthers(answered)) people else unique(to).take(1), emptyList())
    val others = unique(to)
    return MailReplyPeople(people + others, unique(cc))
}

internal fun JSONObject.replyPeople(own: String, all: Boolean): MailReplyPeople =
    mailReplyPeople(text("from"), text("replyTo"), optJSONArray("to").mailAddresses(),
        optJSONArray("cc").mailAddresses(), own, all)

internal fun mailSubject(subject: String, prefix: String): String =
    if (subject.startsWith(prefix, ignoreCase = true)) subject else "$prefix $subject"

/** What an email says, without its markup. */
internal fun JSONObject.mailPlainText(): String {
    val source = text("body")
    if (text("bodyFormat") != "html") return source
    return Html.fromHtml(mailBodyMarkup(source), Html.FROM_HTML_MODE_LEGACY).toString().trim()
}

/** The words the web and Gmail put above a forwarded email. Mail programs look for them. */
internal fun JSONObject.forwardQuote(): String {
    val to = optJSONArray("to")?.let { list ->
        (0 until list.length()).mapNotNull { list.opt(it) as? String }
    }.orEmpty()
    return listOf("", "---------- Forwarded message ---------", "From: " + text("from"), "Date: " + text("receivedAt"),
        "Subject: " + text("subject"), "To: " + to.joinToString(", "), "", mailPlainText()).joinToString("\n")
}

private val consumerDomains = setOf(
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com",
    "mac.com", "yahoo.com", "ymail.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "fastmail.com",
)

private fun mailDomain(address: String) =
    mailAddress(address).takeIf(::validMailAddress)?.substringAfterLast('@')?.lowercase()

/** Whether a message came from outside the organisation the mailbox belongs to. */
internal fun externalSender(from: String, mailbox: String, sentHere: Boolean): Boolean {
    val own = mailDomain(mailbox) ?: return false
    val sender = mailDomain(from) ?: return false
    return !sentHere && own !in consumerDomains && sender != own
}

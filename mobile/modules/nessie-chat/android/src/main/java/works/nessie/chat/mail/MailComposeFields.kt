package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal data class MailContact(val email: String, val name: String)

private fun mailContact(address: String, name: String): MailContact? {
    val email = mailAddress(address).lowercase()
    return MailContact(email, name).takeIf { validMailAddress(email) }
}

/** Everyone in a conversation, offered first when an address is typed. */
internal fun List<JSONObject>.mailCorrespondents(): List<MailContact> = flatMap { message ->
    listOf(message.text("from"), message.text("replyTo")) + listOf("to", "cc").flatMap { field ->
        val list = message.optJSONArray(field)
        (0 until (list?.length() ?: 0)).mapNotNull { list?.opt(it) as? String }
    }
}.mapNotNull { mailContact(it, mailAddressName(it)) }.distinctBy { it.email }

internal fun mailSuggestions(people: List<MailContact>, typed: String, used: List<String>): List<MailContact> {
    val query = typed.trim().lowercase()
    if (query.isEmpty()) return emptyList()
    val seen = used.map(String::lowercase).toMutableSet()
    return people.filter { (query in it.email || query in it.name.lowercase()) && seen.add(it.email) }.take(6)
}

/** The mailbox an email goes out from, with the person's others to choose from. */
@Composable
internal fun MailFrom(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject, senders: List<JSONObject>,
    enabled: Boolean, choose: (AndroidMailAccount) -> Unit,
) {
    val address = grant.text("address").ifEmpty { grant.text("label") }
    NessieInlineField(session.mail("compose.from")) {
        if (senders.size < 2 || !enabled) NessieText(address)
        else NessieMenu(listOf(senders.map { row ->
            val label = row.text("label")
            val own = row.text("address")
            NessieMenuItem(if (label.isEmpty() || label == own) own else "$label ($own)",
                isSelected = row.androidMailAccount() == account) { choose(row.androidMailAccount()) }
        }), session.mail("compose.from")) { NessieText(address, color = NessieColorRole.Link) }
    }
}

/** One line of recipients: each a chip to remove, then the address being typed. The design system has no field
 * for several addresses, so this stands its chips above a text field. */
@Composable
internal fun MailRecipientField(
    session: PageSession, label: String, value: String, enabled: Boolean, checked: Boolean,
    used: List<String>, people: List<MailContact>, change: (String) -> Unit,
) {
    val parts = mailRecipientParts(value)
    val chosen = parts.dropLast(1).map(::mailAddress).filter(String::isNotBlank)
    val typed = parts.last().trimStart()
    var editing by remember { mutableStateOf(false) }
    fun finish(address: String) = change(mailRecipientText(chosen + address))
    val wrong = checked && recipients(value).any { !validMailAddress(it) }
    NessiePageMargin {
        NessieFormField(label, error = if (wrong) session.mail("compose.fixRecipients") else null) {
            NessieTextField(typed, { text ->
                editing = true
                val done = text.endsWith(' ') && validMailAddress(text.trim())
                change(mailRecipientText(chosen) + if (done) text.trim() + ", " else text)
            }, session.copy("Add recipient"), hasError = wrong, enabled = enabled,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false),
                onSubmit = { if (typed.isNotBlank()) finish(mailAddress(typed)) })
        }
    }
    if (chosen.isNotEmpty()) NessieChipStrip {
        chosen.forEachIndexed { index, address ->
            NessieChip(address, icon = if (validMailAddress(address)) null else NessieIconName.CircleAlert,
                onRemove = if (!enabled) null else ({
                    change(mailRecipientText(chosen.filterIndexed { at, _ -> at != index }) + typed)
                }))
        }
    }
    val query = typed.trim()
    if (!editing || !enabled || query.isEmpty() || query.length > 200) return
    val saved = readPage(query, 0) {
        if (query.length < 2) return@readPage emptyList<MailContact>()
        delay(250)
        val path = clientsQuery("/api/v1/comms/contacts/search", mapOf("teamId" to session.route.team, "q" to query))
        session.get(path).rows("contacts").mapNotNull { mailContact(it.text("email"), it.text("label")) }
    }
    for (contact in mailSuggestions(people + saved.value.orEmpty(), query, used)) {
        NessieListRow(contact.name.ifBlank { contact.email }, subtitle = contact.email, onClick = {
            editing = false
            finish(contact.email)
        })
    }
}

/** The team, offered next to a conversation's own people. An email can be written without it. */
internal suspend fun PageSession.mailTeam(): List<MailContact> = try {
    page("/api/v1/identity/users").rows("data").mapNotNull { mailContact(it.text("email"), it.text("displayName")) }
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    emptyList()
}

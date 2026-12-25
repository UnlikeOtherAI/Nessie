package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.nessieMarkdown
import works.nessie.ui.nessiePlainText

private fun JSONObject.forwardedFiles() = rows("forwarded").map {
    ForwardedFile(it.text("name"), it.obj("reference"), it.optLong("sizeBytes", -1))
}

private fun List<ForwardedFile>.keep() = JSONArray(map {
    JSONObject().put("name", it.name).put("reference", it.reference).put("sizeBytes", it.bytes)
})

/** What the person writes. The phone keeps it until the email is on its way. */
@Stable
internal class MailDraftFields(saved: JSONObject) {
    var to by mutableStateOf(saved.text("toText"))
    var cc by mutableStateOf(saved.text("ccText"))
    var bcc by mutableStateOf(saved.text("bccText"))
    var subject by mutableStateOf(saved.text("subject"))
    var body by mutableStateOf(saved.text("body"))
    var signature by mutableStateOf(saved.opt("includeSignature") as? Boolean)
    var rich by mutableStateOf(saved.text("format") != "plain")
        private set
    /** The plain words and what they looked like before, so that turning Plain off again loses no formatting. */
    private var formatted: Pair<String, String>? = null
    var attachments by mutableStateOf(saved.rows("attachments"))
    var documents by mutableStateOf(saved.rows("documents"))
    var forwarded by mutableStateOf(saved.forwardedFiles())

    val files get() = attachments.size + documents.size + forwarded.size
    val bytes get() = attachments.sumOf { it.optLong("sizeBytes").coerceAtLeast(0) } +
        forwarded.sumOf { it.bytes.coerceAtLeast(0) }
    val addresses get() = listOf(to, cc, bcc).flatMap(::recipients)
    /** Files the provider's own draft holds. They have a fingerprint instead of an upload. */
    val held get() = attachments.map { it.text("fingerprint") }.filter(String::isNotEmpty)
    val complete get() = recipients(to).isNotEmpty() && body.isNotBlank()

    /** A plain email sends exactly what the person sees and typed, with no Markdown signs in it. */
    fun format(next: Boolean) {
        if (next == rich) return
        rich = next
        if (next) {
            body = formatted?.takeIf { it.first == body }?.second ?: nessieMarkdown(body)
            formatted = null
        } else {
            val words = nessiePlainText(body)
            formatted = words to body
            body = words
        }
    }

    /** Adds text that was not typed into the message, such as dictated words. */
    fun append(words: String) {
        body = listOf(body, if (rich) nessieMarkdown(words) else words).filter(String::isNotBlank).joinToString(" ")
    }

    /** Turns what is still being typed into recipients. */
    fun commit() {
        to = mailRecipientText(recipients(to))
        cc = mailRecipientText(recipients(cc))
        bcc = mailRecipientText(recipients(bcc))
    }

    fun keep(): JSONObject = JSONObject().put("toText", to).put("ccText", cc).put("bccText", bcc)
        .put("subject", subject).put("body", body).put("includeSignature", signature)
        .put("format", if (rich) "rich" else "plain")
        .put("attachments", JSONArray(attachments)).put("documents", JSONArray(documents))
        .put("forwarded", forwarded.keep())

    fun payload(source: String): JSONObject = JSONObject().put("to", JSONArray(recipients(to)))
        .put("cc", JSONArray(recipients(cc))).put("bcc", JSONArray(recipients(bcc)))
        .put("subject", subject.replace('\r', ' ').replace('\n', ' ')).put("body", body)
        .put("format", if (rich) "rich" else "plain").put("includeSignature", signature)
        .put("attachmentIds", JSONArray(attachments.filter { it.text("fingerprint").isEmpty() }
            .map { it.id }.filter(String::isNotEmpty)))
        .put("documentIds", JSONArray(documents.map { it.id }))
        .put("forwardedAttachments", JSONArray(forwarded.map { it.reference }))
        .apply { if (source == "gmail") put("retainedAttachmentFingerprints", JSONArray(held)) }
}

/** What an email starts from: what is kept, an agent's card, the provider's draft, the message answered or the link. */
internal fun PageSession.mailDraftStart(
    account: AndroidMailAccount, own: String, seed: MailComposeSeed, mode: String?, thread: String, folder: String?,
): JSONObject {
    seed.receipt.optJSONObject("form")?.let { return it }
    seed.proposal?.let { proposal ->
        val fields = JSONObject(proposal.fields.toString())
        for (key in listOf("toText", "ccText", "bccText")) {
            fields.put(key, mailRecipientText(recipients(fields.text(key))))
        }
        return fields
    }
    val draft = seed.form
    if (draft.length() > 0) return JSONObject()
        .put("toText", mailRecipientText(draft.optJSONArray("to").mailAddresses()))
        .put("ccText", mailRecipientText(draft.optJSONArray("cc").mailAddresses()))
        .put("bccText", mailRecipientText(draft.optJSONArray("bcc").mailAddresses()))
        .put("subject", draft.text("subject")).put("body", draft.text("body")).put("format", draft.text("format"))
        .put("includeSignature", draft.opt("includeSignature")).put("attachments", JSONArray(draft.rows("attachments")))
    val message = seed.source
    val forward = mode == "forward"
    val people = message?.takeUnless { forward }?.replyPeople(own, mode == "replyAll")
    fun named(name: String) = uri.getQueryParameter(name)
    return JSONObject()
        .put("toText", mailRecipientText(named("to")?.let(::recipients) ?: people?.to.orEmpty()))
        .put("ccText", mailRecipientText(people?.cc.orEmpty()))
        .put("subject", named("subject")
            ?: message?.let { mailSubject(it.text("subject"), if (forward) "Fwd:" else "Re:") }.orEmpty())
        .put("body", named("body") ?: message?.takeIf { forward }?.forwardQuote().orEmpty())
        .put("forwarded", if (!forward) JSONArray()
            else forwardedFiles(account, thread, message, folder, MAIL_FILE_LIMIT).keep())
}

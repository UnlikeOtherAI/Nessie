package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject

/** "From Help email → casey@acme.example". A Facebook or Instagram address is a Page-scoped id and a Nessie
 * customer's reply goes to their Nessie messages, so those say the name. */
internal fun PageSession.inboxReplyLine(stream: JSONObject, senders: Map<String, JSONObject>): String {
    val provider = stream.text("provider")
    val from = senders[stream.text("endpointId")]?.text("label").orEmpty()
    val to = if (provider in setOf("facebook", "instagram", "nessie"))
        customerName(stream.text("customerDisplayName"), provider) else stream.text("customerAddress")
    return inbox("composer.fromTo",
        "from" to from.ifEmpty { inbox("queue.accountUnavailable") }, "to" to to)
}

/** Says beforehand that a translated conversation's reply leaves in the client's language. */
@Composable
internal fun InboxSentIn(session: PageSession, detail: JSONObject) {
    val policy = detail.obj("clientLanguagePolicy")
    val target = policy.text("preferredLanguage").ifEmpty { policy.optJSONArray("languages")?.optString(0).orEmpty() }
    val translation = detail.obj("translation")
    if (translation.optBoolean("active") && target.isNotEmpty() && target != "und" &&
        baseLanguage(target) != baseLanguage(translation.text("targetLanguage"))) {
        InboxCaption(session.inbox("composer.sentIn", "language" to session.languageName(target)))
    }
}

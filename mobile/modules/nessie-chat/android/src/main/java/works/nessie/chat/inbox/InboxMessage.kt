package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun InboxMessage(
    session: PageSession, message: JSONObject, conversation: JSONObject,
    base: String, actions: PageActions, permissions: JSONObject, translation: JSONObject,
    saveFile: (String, String) -> Unit,
    createTicket: (() -> Unit)? = null,
) {
    val kind = message.text("kind")
    val deleted = message.optBoolean("deletedByCustomer")
    val provider = streamProvider(conversation, message)
    val authorKind = message.text("authorKind")
    val sender = if (authorKind == "provider") {
        session.inbox("messages.sentFrom", "provider" to session.inbox("providers.$provider"))
    } else message.text("authorLabel").ifBlank {
        if (kind == "inbound") session.customerName(conversation.text("customerLabel"), provider)
        else session.inbox("messages.unknownAuthor")
    }
    val canManage = permissions.optBoolean("canManage")
    val menu = buildList {
        if (!deleted && createTicket != null) {
            add(NessieMenuItem(session.inbox("tickets.createFromMessage"), onClick = createTicket))
        }
    }.let { if (it.isEmpty()) emptyList() else listOf(it) }
    val occurred = message.text("occurredAt")
    NessieMessageRow(sender, session.copy.date(occurred), { NessieAvatar(sender) }, menu = menu,
        tag = session.inbox("messages.agent").takeIf { authorKind == "agent" },
        note = session.inbox("reader.internalNote").takeIf { kind == "note" }) {
        if (deleted) NessieText(session.inbox("messages.unsent"))
        else {
            InboxMessageWords(session, message, base, translation, provider)
            InboxFiles(session, base, message, provider, actions, canManage, saveFile)
        }
        if (kind == "inbound" && message.text("replyDisposition") == "no_reply_needed") {
            InboxCaption(session.inbox("reader.noReplyNeeded"))
        }
        if (kind == "outbound") InboxMessageDelivery(session, message, provider, occurred)
        val disposition = message.text("replyDisposition")
        if (!deleted && permissions.optBoolean("canUpdateState") && kind == "inbound" &&
            disposition in setOf("needs_reply", "no_reply_needed")) {
            val skip = disposition == "needs_reply"
            PageButton(session.inbox(if (skip) "reader.noReplyNeeded" else "timeline.needsReply"), actions.busy == null) {
                actions.submit("disposition", session.inbox("reader.actionError")) {
                    session.exchange("/api/v1/comms/messages/${segment(message.id)}/no-reply-needed",
                        if (skip) "POST" else "DELETE", JSONObject().put("expectedRevision", conversation.optInt("revision")))
                    actions.refresh()
                }
            }
        }
    }
}

@Composable
private fun InboxMessageDelivery(session: PageSession, message: JSONObject, provider: String, occurred: String) {
    if (message.text("deliveryState") != "failed") {
        val receipt = session.inboxDelivery(message, provider, occurred)
        if (receipt.isNotEmpty()) InboxCaption(receipt)
    } else {
        val failure = message.text("deliveryErrorCode")
        val credit = if (provider == "sms") smsRefusal(failure) else null
        if (credit != null) InboxFunding(session, credit)
        else if (failure in setOf("NEEDS_REAUTHORIZATION", "WINDOW_CLOSED", "RECIPIENT_UNAVAILABLE",
                "RATE_LIMITED", "PROVIDER_REJECTED") && provider.isNotBlank()) {
            PageNote(session.inbox("messages.deliveryError.$failure", "provider" to session.inbox("providers.$provider")))
        } else PageNote(session.inbox("reader.delivery.failed"))
    }
    val item = segment(message.text("outboxItemId"))
    if (item.isNotEmpty()) {
        NessieLink(session.inbox("followup.openSent"), onClick = { session.open("/comms/outbox/$item?view=sent") })
    }
}

/** The body in the language the team reads, with the words that travelled kept underneath. */
@Composable
private fun InboxMessageWords(
    session: PageSession, message: JSONObject, base: String, translation: JSONObject, provider: String,
) {
    val raw = message.text("body")
    if (raw.isBlank()) return
    val kind = message.text("kind")
    val target = translation.text("targetLanguage")
    val active = translation.optBoolean("active") && target.isNotEmpty()
    val source = message.optJSONObject("translationSource")
    val retained = source?.takeIf {
        active && kind == "outbound" && baseLanguage(it.text("sourceLanguage")) == baseLanguage(target)
    }
    val automatic = active && (kind == "inbound" ||
        kind == "outbound" && source != null && baseLanguage(source.text("sourceLanguage")) != baseLanguage(target))
    var translated by remember(base, message.id, raw, target) { mutableStateOf<JSONObject?>(null) }
    var original by remember(base, message.id, target) { mutableStateOf(false) }
    var failed by remember(base, message.id, raw, target) { mutableStateOf(false) }
    var requested by remember(base, message.id, raw, target) { mutableIntStateOf(0) }
    var fetching by remember(base, message.id, raw, target) { mutableStateOf(false) }
    LaunchedEffect(base, message.id, raw, target, automatic, requested) {
        if (translated != null || !automatic && requested == 0 || target.isEmpty()) return@LaunchedEffect
        fetching = true
        failed = false
        try {
            translated = session.post("$base/messages/${segment(message.id)}/translation",
                JSONObject().put("targetLanguage", target))
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true }
        finally { fetching = false }
    }
    val result = translated?.takeIf { it.text("targetLanguage") == target }
    val shown = if (original) "" else result?.text("body") ?: retained?.text("body").orEmpty()
    val displayed = shown.ifEmpty { raw }
    if (provider == "email" && isCommsEmailHtml(displayed)) {
        InboxEmailBody(session, message.id + ":" + target, displayed, alwaysLoad = kind == "outbound")
    } else NessieText(displayed, selectable = true)
    val language = if (shown.isNotEmpty() && result != null) result.text("sourceLanguage")
        else retained?.text("targetLanguage").orEmpty()
    if (shown.isNotEmpty() && language.isNotEmpty() && shown.trim() != raw.trim()) {
        InboxCaption(session.inbox(if (kind == "outbound") "translation.sentToClientIn" else "translation.customerWroteIn",
            "language" to session.languageName(language)))
        NessieText(if (provider == "email") commsEmailPlainText(raw) else raw, role = NessieTextRole.Caption,
            color = NessieColorRole.InkMuted, selectable = true)
    }
    if (fetching) InboxCaption(session.inbox("translation.translating"))
    if (failed) NessieErrorState(session.inbox("translation.translateFailed"), layout = NessieStateLayout.Inline)
    if (translation.optBoolean("available") && target.isNotEmpty()) {
        val known = result != null || retained != null
        val label = if (!known) "translation.translateMessage"
            else if (shown.isEmpty()) "translation.showTranslation" else "translation.showOriginal"
        PageButton(session.inbox(label), !fetching) {
            if (known) original = !original else requested++
        }
    }
}

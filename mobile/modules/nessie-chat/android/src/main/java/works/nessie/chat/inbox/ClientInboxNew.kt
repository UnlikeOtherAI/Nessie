package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun InboxNewMessage(
    session: PageSession, senders: List<JSONObject>, actions: PageActions, close: () -> Unit,
) {
    val store = rememberClientDraftStore(session, "first-message")
    val recovery = readPage(store, 0) { store.read() }
    if (recovery.failed) {
        NessieErrorState(session.inbox("reader.deliveryUnknown"))
        return
    }
    val saved = recovery.value ?: return
    val request = saved.optJSONObject("request")
    var endpoint by remember { mutableStateOf(request?.text("endpointId") ?: senders.firstOrNull()?.id.orEmpty()) }
    val sender = senders.firstOrNull { it.id == endpoint }
    if (sender == null) {
        PageNote(session.inbox("reader.replyUnavailable"))
        PageButton(session.inbox("newSms.cancel"), true, onClick = close)
        return
    }
    key(endpoint) {
        val writing = rememberClientDraftStore(session, "first-message/writing/$endpoint")
        val restored = readPage(writing, 0) { writing.read() }
        if (restored.failed) NessieErrorState(session.inbox("reader.replyError"))
        else restored.value?.let { draft ->
            InboxFirstEditor(session, store, writing, saved, draft, sender, senders, actions, close) { endpoint = it }
        }
    }
}

@Composable
private fun InboxFirstEditor(
    session: PageSession, store: ClientDraftStore, writing: ClientDraftStore, saved: JSONObject, draft: JSONObject,
    sender: JSONObject, senders: List<JSONObject>, actions: PageActions, close: () -> Unit, select: (String) -> Unit,
) {
    val endpoint = sender.id
    val email = sender.text("provider") == "email"
    val request = saved.optJSONObject("request")?.takeIf { it.text("endpointId") == endpoint }
    val original = request ?: draft
    var to by remember { mutableStateOf(original.text("to")) }
    var subject by remember { mutableStateOf(original.text("subject")) }
    var body by remember { mutableStateOf(original.text("body")) }
    var attachments by remember { mutableStateOf((if (request != null) saved else draft).rows("files")) }
    var pending by remember { mutableStateOf(request) }
    var conversation by remember { mutableStateOf(saved.text("conversation")) }
    var message by remember { mutableStateOf(saved.text("message")) }
    var existingConversation by remember { mutableStateOf("") }
    var refused by remember { mutableStateOf<Boolean?>(null) }
    var status by remember { mutableStateOf(if (request != null) "reader.deliveryUnknown" else "") }
    suspend fun persist(payload: JSONObject) {
        store.save(JSONObject().put("request", payload).put("files", JSONArray(attachments))
            .put("conversation", conversation).put("message", message))
    }
    suspend fun saveDraft() {
        if (to.isEmpty() && subject.isEmpty() && body.isEmpty() && attachments.isEmpty()) writing.clear()
        else writing.save(JSONObject().put("to", to).put("body", body).put("subject", subject)
            .put("files", JSONArray(attachments)))
    }
    LaunchedEffect(to, body, subject, attachments, actions.busy, pending) {
        if (pending == null && actions.busy == null) {
            delay(250)
            try { saveDraft() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { status = "reader.replyError" }
        }
    }
    fun openConversation(id: String) {
        session.open(clientsQuery("/comms/conversations/" + segment(id), mapOf("endpoint" to endpoint)))
    }
    suspend fun sent(id: String) {
        require(id.isNotBlank())
        writing.clear()
        store.clear()
        openConversation(id)
    }
    val pick = rememberMailFilePicker(session, actions) { attachments = attachments + it }
    val editable = pending == null && actions.busy == null
    if (senders.size > 1 && editable) InboxChoice(sender.text("label"), senders.map { row ->
        row.text("label") to {
            actions.submit("sender", session.inbox("reader.replyError")) { saveDraft(); select(row.id) }
        }
    })
    NessieTextField(to, { to = it }, session.inbox(if (email) "newEmail.to" else "newSms.to"), enabled = editable)
    if (email) NessieTextField(subject, { subject = it }, session.inbox("newEmail.subject"), enabled = editable)
    NessieTextArea(body, { body = it }, session.inbox(if (email) "newEmail.messageHelp" else "newSms.message"),
        enabled = editable)
    if (email) {
        if (editable) {
            OutreachEmailMedia(session, actions) { body = listOf(body, it).filter(String::isNotBlank).joinToString("\n") }
            OutreachSignature(session, sender)
        }
        attachments.forEach { file ->
            NessieListRow(file.text("filename"), onClick = {
                if (editable) attachments = attachments.filter { it.id != file.id }
            })
        }
        PageButton(session.mail("addAttachment"), editable && attachments.size < 10, onClick = pick)
    } else {
        PageNote(session.smsEstimate(body))
        refused?.let { InboxFunding(session, it) }
    }
    if (existingConversation.isNotEmpty()) {
        PageNote(session.inbox("newSms.existingSaved"))
        PageButton(session.inbox("newSms.openExisting")) { openConversation(existingConversation) }
    } else if (conversation.isNotEmpty()) {
        PageButton(session.inbox("sender.openConversation")) { openConversation(conversation) }
    }
    val media = EmailMediaReview(session, if (email && pending == null) body else "")
    if (status.isNotEmpty()) PageNote(session.inbox(status))
    PageButton(session.inbox(if (pending == null) "composer.send" else "reader.checkDelivery"),
        actions.busy == null && media.allowed && to.isNotBlank() && body.isNotBlank() && (!email || subject.isNotBlank())) {
        actions.submit("new-message", session.inbox("reader.replyError")) {
            if (conversation.isNotEmpty() && message.isNotEmpty()) {
                val latest = session.get("$CLIENT_CONVERSATIONS/${segment(conversation)}").rows("messages")
                    .firstOrNull { it.id == message }?.text("deliveryState")
                if (latest == "sent") {
                    sent(conversation)
                    return@submit
                }
                if (latest == "failed") {
                    store.clear()
                    pending = null
                    conversation = ""
                    message = ""
                    status = "reader.delivery.failed"
                    return@submit
                }
            }
            val existing = pending
            val payload = existing ?: JSONObject().put("endpointId", endpoint).put("to", to.trim()).put("body", body)
                .put("idempotencyKey", UUID.randomUUID().toString()).apply {
                    if (email) {
                        put("subject", subject)
                        put("attachmentIds", JSONArray(attachments.map { it.id }.filter(String::isNotEmpty)))
                    }
                }
            if (existing == null) {
                refused = null
                existingConversation = ""
                if (email) media.validate(body)
                saveDraft()
                persist(payload)
            }
            pending = payload
            val channel = if (email) "email" else "sms"
            val result = try {
                session.post("/api/v1/comms/$channel/conversations", payload)
            } catch (error: PageFailure) {
                val credit = if (email || existing != null) null else smsRefusal(error.detail?.text("code").orEmpty())
                if (existing == null && (credit != null || error.definiteDeliveryFailure())) {
                    store.clear()
                    pending = null
                }
                if (credit != null) { refused = credit; status = ""; return@submit }
                if (pending != null) status = "reader.deliveryUnknown"
                throw error
            }
            conversation = result.text("conversationId")
            message = result.text("messageId")
            when {
                result.optBoolean("existing") && message.isEmpty() -> {
                    store.clear()
                    pending = null
                    existingConversation = conversation
                    conversation = ""
                    status = ""
                }
                result.text("deliveryState") == "sent" -> sent(conversation)
                result.text("deliveryState") == "failed" -> {
                    store.clear()
                    conversation = ""; message = ""
                    pending = null
                    status = "reader.delivery.failed"
                }
                else -> { persist(payload); status = "reader.deliveryUnknown" }
            }
        }
    }
    PageButton(session.inbox("newSms.cancel"), actions.busy == null) {
        actions.submit("close", session.inbox("reader.replyError")) {
            if (pending == null) saveDraft()
            close()
        }
    }
}

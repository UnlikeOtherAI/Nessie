package works.nessie.chat

import androidx.compose.runtime.*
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
        PageButton(session.inbox("newSms.cancel"), true, close)
        return
    }
    val email = sender.text("provider") == "email"
    var to by remember { mutableStateOf(request?.text("to").orEmpty()) }
    var subject by remember { mutableStateOf(request?.text("subject").orEmpty()) }
    var body by remember { mutableStateOf(request?.text("body").orEmpty()) }
    var attachments by remember { mutableStateOf(saved.rows("files")) }
    var pending by remember { mutableStateOf(request) }
    var conversation by remember { mutableStateOf(saved.text("conversation")) }
    var message by remember { mutableStateOf(saved.text("message")) }
    var status by remember { mutableStateOf(if (request != null) "reader.deliveryUnknown" else "") }
    suspend fun persist(payload: JSONObject) {
        store.save(JSONObject().put("request", payload).put("files", JSONArray(attachments))
            .put("conversation", conversation).put("message", message))
    }
    val pick = rememberMailFilePicker(session, actions) { attachments = attachments + it }
    val editable = pending == null && actions.busy == null
    if (senders.size > 1 && editable) InboxChoice(sender.text("label"), senders.map { row ->
        row.text("label") to { endpoint = row.id }
    })
    NessieTextField(to, { to = it }, session.inbox(if (email) "newEmail.to" else "newSms.to"), enabled = editable)
    if (email) NessieTextField(subject, { subject = it }, session.inbox("newEmail.subject"), enabled = editable)
    NessieTextArea(body, { body = it }, session.inbox(if (email) "newEmail.messageHelp" else "newSms.message"),
        enabled = editable)
    if (email) {
        attachments.forEach { file ->
            NessieListRow(file.text("filename"), onClick = {
                if (editable) attachments = attachments.filter { it.id != file.id }
            })
        }
        PageButton(session.mail("addAttachment"), editable && attachments.size < 10, pick)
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
                    store.clear()
                    session.open("/comms/conversations/" + segment(conversation))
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
                if (email) media.validate(body)
                persist(payload)
            }
            pending = payload
            val channel = if (email) "email" else "sms"
            val result = try {
                session.post("/api/v1/comms/$channel/conversations", payload)
            } catch (error: PageFailure) {
                if (existing == null && error.definiteDeliveryFailure()) {
                    store.clear()
                    pending = null
                }
                if (pending != null) status = "reader.deliveryUnknown"
                throw error
            }
            conversation = result.text("conversationId")
            message = result.text("messageId")
            when {
                result.text("deliveryState") == "sent" || result.optBoolean("existing") && message.isEmpty() -> {
                    store.clear()
                    pending = null
                    if (conversation.isNotEmpty()) session.open("/comms/conversations/" + segment(conversation))
                }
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
    PageButton(session.inbox("newSms.cancel"), pending == null && actions.busy == null, close)
}

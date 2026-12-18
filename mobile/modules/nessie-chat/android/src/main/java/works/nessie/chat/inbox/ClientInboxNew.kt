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
    var endpoint by remember { mutableStateOf(senders.firstOrNull()?.id.orEmpty()) }
    val sender = senders.firstOrNull { it.id == endpoint } ?: return
    val email = sender.text("provider") == "email"
    var to by remember { mutableStateOf("") }
    var subject by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    var attachments by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var pending by remember { mutableStateOf<JSONObject?>(null) }
    var conversation by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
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
        PageButton(session.mail("addAttachment"), editable, pick)
    }
    if (status.isNotEmpty()) PageNote(session.inbox(status))
    PageButton(session.inbox("composer.send"),
        actions.busy == null && to.isNotBlank() && body.isNotBlank() && (!email || subject.isNotBlank())) {
        actions.submit("new-message", session.inbox("reader.replyError")) {
            if (conversation.isNotEmpty() && message.isNotEmpty()) {
                val latest = session.get("$CLIENT_CONVERSATIONS/${segment(conversation)}").rows("messages")
                    .firstOrNull { it.id == message }?.text("deliveryState")
                if (latest == "sent") {
                    session.open("/comms/conversations/" + segment(conversation))
                    return@submit
                }
                if (latest == "failed") {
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
            pending = payload
            val channel = if (email) "email" else "sms"
            val result = try {
                session.post("/api/v1/comms/$channel/conversations", payload)
            } catch (error: PageFailure) {
                val http = error.code.removePrefix("HTTP_").toIntOrNull()
                if (existing == null && http != null && http in 400..499 &&
                    error.detail?.text("code") !in setOf("DELIVERY_UNKNOWN", "SEND_KEY_REUSED")) pending = null
                if (pending != null) status = "reader.deliveryUnknown"
                throw error
            }
            conversation = result.text("conversationId")
            message = result.text("messageId")
            when {
                result.text("deliveryState") == "sent" || result.optBoolean("existing") && message.isEmpty() -> {
                    pending = null
                    if (conversation.isNotEmpty()) session.open("/comms/conversations/" + segment(conversation))
                }
                result.text("deliveryState") == "failed" -> {
                    pending = null
                    status = "reader.delivery.failed"
                }
                else -> status = "reader.deliveryUnknown"
            }
        }
    }
    PageButton(session.inbox("newSms.cancel"), pending == null && actions.busy == null, close)
}

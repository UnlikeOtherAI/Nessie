package works.nessie.chat

import org.json.JSONObject

internal fun PageSession.inboxDelivery(delivery: JSONObject, provider: String, sent: String): String {
    return when (val state = delivery.text("deliveryState")) {
        "sent" -> {
            val read = delivery.text("readAt")
            val delivered = delivery.text("deliveredAt")
            val key = when {
                read.isNotEmpty() -> "readAt"
                delivered.isNotEmpty() -> "deliveredAt"
                provider == "email" -> "sentNoReceipt"
                else -> "sentAt"
            }
            inbox("reader.delivery.$key", "time" to copy.date(read.ifBlank { delivered.ifBlank { sent } }))
        }
        "pending", "dispatching", "failed", "delivery_unknown" -> inbox("reader.delivery.$state")
        else -> ""
    }
}

internal fun PageSession.inboxQueueDetail(row: JSONObject): String {
    val latest = row.obj("latestMessage")
    val conversations = row.optInt("conversationCount")
    val attachment = latest.text("attachment")
    val status = row.text("state")
    val topic = if (conversations > 1) inbox("sender.conversations", "count" to conversations) else row.text("topic")
    val state = when (status) {
        "open" -> inbox("filters.open")
        "needs_reply", "waiting_on_customer", "needs_routing", "snoozed", "resolved", "closed_inactivity" ->
            inbox("states.$status")
        else -> ""
    }
    val context = listOf(state, row.text("assignedUserLabel"), row.obj("lifecycle").text("label"))
        .filter(String::isNotBlank).joinToString(" · ")
    val preview = if (attachment.isNotEmpty()) inbox("attachments.$attachment") else latest.text("preview")
    val receipt = inboxDelivery(row.obj("latestDelivery"), row.text("provider"), latest.text("occurredAt"))
    return listOf(topic, preview, receipt, context).filter(String::isNotBlank).distinct().joinToString("\n")
}

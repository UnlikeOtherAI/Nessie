package works.nessie.chat

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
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

/** How long a customer has waited for an answer, short: "5m", "3h", "2d". */
internal fun PageSession.inboxWait(since: String): String {
    val date = parseTime(since) ?: return ""
    val minutes = maxOf(0L, (System.currentTimeMillis() - date.time) / 60_000)
    val measure = when {
        minutes >= 1440 -> Measure(minutes / 1440, MeasureUnit.DAY)
        minutes >= 60 -> Measure(minutes / 60, MeasureUnit.HOUR)
        else -> Measure(minutes, MeasureUnit.MINUTE)
    }
    return MeasureFormat.getInstance(copy.locale, MeasureFormat.FormatWidth.NARROW).format(measure)
}

/** A personal channel is its owner's; otherwise a person wins over the channel's agent. */
private fun PageSession.inboxOwner(row: JSONObject, presence: Map<String, String>?): String {
    if (row.text("audience") == "personal") return inbox("audience.onlyYou")
    val holder = row.text("assignedUserLabel")
    if (holder.isNotEmpty()) {
        // In words whether they are there, where the web rings their picture.
        val user = row.text("assignedUserId")
        if (user.isEmpty() || presence == null) return holder
        val state = presence[user].orEmpty().ifEmpty { "offline" }
        return "$holder · " + copy.text("ClientsWork", "dashboard.members.status.$state")
    }
    val automation = row.obj("automation")
    val agent = automation.obj("agent").text("name")
    return when {
        agent.isEmpty() -> ""
        automation.text("state") in setOf("on", "working", "awaiting_approval") -> agent
        automation.text("state") == "paused_by_agent" -> inbox("queue.agentNeedsHelp", "agent" to agent)
        else -> ""
    }
}

internal fun PageSession.inboxQueueDetail(row: JSONObject, presence: Map<String, String>? = null): String {
    val latest = row.obj("latestMessage")
    val conversations = row.optInt("conversationCount")
    val attachment = latest.text("attachment")
    val status = row.text("state")
    val preview = if (attachment.isNotEmpty()) inbox("attachments.$attachment") else latest.text("preview")
    // An email's subject says what the name does not; a chat's topic is its first words again.
    val subject = when {
        row.text("provider") != "email" -> if (preview.isEmpty()) row.text("topic") else ""
        conversations > 1 -> inbox("sender.conversations", "count" to conversations)
        else -> row.text("topic")
    }
    val said = if (preview.isNotEmpty() && latest.text("kind") == "inbound") {
        inbox("dashboard.inbox.customerWroteLast") + ": " + preview
    } else preview
    val state = when (status) {
        "open" -> inbox("filters.open")
        "needs_reply", "waiting_on_customer", "needs_routing", "snoozed", "resolved", "closed_inactivity" ->
            inbox("states.$status")
        else -> ""
    }
    val wait = inboxWait(row.text("oldestNeedsReplyAt"))
    val waiting = if (wait.isEmpty()) "" else inbox("reader.waitingFor", "wait" to wait)
    val provider = inbox("providers." + row.text("provider"))
    val context = listOf(provider, state, waiting)
        .filter(String::isNotBlank).joinToString(" · ")
    val receipt = inboxDelivery(row.obj("latestDelivery"), row.text("provider"), latest.text("occurredAt"))
    return listOf(subject, said, receipt, context, inboxOwner(row, presence)).filter(String::isNotBlank).distinct()
        .joinToString("\n")
}

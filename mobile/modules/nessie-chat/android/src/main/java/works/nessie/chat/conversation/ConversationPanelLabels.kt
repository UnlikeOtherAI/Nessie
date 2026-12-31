package works.nessie.chat

import org.json.JSONObject

internal data class ConversationTodo(val title: String, val detail: String, val path: String, val thread: String = "")

internal fun conversationTodo(t: PageCopy, agent: String, item: JSONObject): ConversationTodo? {
    val kind = item.text("kind")
    if (kind !in setOf("todo", "template")) return null
    val row = item.obj(kind)
    val id = segment(row.id)
    if (id.isEmpty() || segment(agent).isEmpty()) return null
    val todo = kind == "todo"
    val parts = mutableListOf<String>()
    if (todo) {
        parts += t(when (row.text("status")) {
            "running" -> "In progress"
            "completed" -> "Completed"
            "cancelled" -> "Cancelled"
            else -> "Open"
        })
        val steps = row.rows("steps")
        parts += "${steps.count { it.text("status") == "completed" }}/${steps.size}"
    } else {
        parts += t("Template")
        parts += t(when (row.text("status")) {
            "draft" -> "Draft"
            "archived" -> "Archived"
            else -> "Active"
        })
    }
    if (row.text("visibility") == "private") parts += t("Only you")
    val collection = if (todo) "todos" else "todo-templates"
    return ConversationTodo(row.text(if (todo) "title" else "name"), parts.joinToString(" · "),
        "/admin/agents/${segment(agent)}/$collection/$id", if (todo) row.text("threadId") else "")
}

internal fun agentAvailabilityState(value: JSONObject, now: Long = System.currentTimeMillis()): String =
    value.text("availability").takeIf { (parseTime(value.text("validUntil"))?.time ?: 0L) > now } ?: "unknown"

internal fun agentAvailabilityLabel(t: PageCopy, value: JSONObject): String? {
    val inference = value.optJSONObject("inference") ?: return null
    val chatGPT = inference.text("provider") == "executor/chatgpt"
    val state = agentAvailabilityState(value)
    val reason = value.text("reason")
    if (state == "offline" && reason == "needs_reauthorization")
        return t(if (chatGPT) "ChatGPT needs choosing again" else "Local model needs choosing again")
    if (chatGPT) return t(when (state) {
        "online" -> "ChatGPT ready"
        "offline" -> "ChatGPT computer offline"
        else -> "ChatGPT availability unknown"
    })
    if (state == "offline" && reason == "not_shared") return t("Local model not shared with your team")
    if (state == "online" && reason == "busy") return t("Local model busy — new messages wait their turn")
    return t(when (state) {
        "online" -> "Local model online"
        "offline" -> "Local model offline"
        else -> "Local model availability unknown"
    })
}

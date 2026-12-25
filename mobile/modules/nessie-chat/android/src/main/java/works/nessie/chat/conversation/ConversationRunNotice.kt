package works.nessie.chat

import java.text.NumberFormat
import org.json.JSONObject

/**
 * A run the server stopped, paused or gated stores why as a versioned notice (`AgentRunNoticeSchema` in
 * `@nessie/schemas`) beside its English content. The viewer reads the web's `runNotice.*` words instead.
 * Null when the message's content is what there is to read.
 */
internal fun runNoticeText(copy: PageCopy, message: JSONObject): String? {
    val metadata = message.obj("metadata")
    val delegated = metadata.text("delegatedByAgentId").isNotEmpty() && metadata.text("delegatedFromRunId").isNotEmpty()
    val role = message.text("role")
    if (metadata.text("authorship") == "person" || !(role == "assistant" || (role == "user" && delegated))) return null
    val notice = (listOf(metadata.obj("agentPresentationNotice")) +
        listOf("runStop", "approvalGate", "accessNotice").map { metadata.obj(it).obj("notice") })
        .firstOrNull { it.optInt("version") == 1 } ?: return null
    val body = copy.runNotice(notice) ?: return null
    return if (notice.optBoolean("partial")) message.text("content") + "\n\n_" + body + "_" else body
}

private fun PageCopy.say(key: String, vararg values: Any): String = invoke("runNotice.$key", *values)

private fun PageCopy.runNotice(notice: JSONObject): String? {
    val tool = notice.text("toolName")
    val partial = notice.optBoolean("partial")
    return when (notice.text("key")) {
        "cancelled" -> say(if (partial) "cancelPartial" else "cancelEmpty")
        "provider_wait" -> say("providerWait")
        "paused" -> {
            val next = say(if (notice.optBoolean("continuable")) "pauseContinue" else "pauseRestart")
            if (notice.text("reason") == "no_progress") say("pauseNoProgress", next)
            else say(if (partial) "pausePartial" else "pauseEmpty", next)
        }
        "approval_tool" ->
            if (tool == "email_send" || tool == "email_subscribers_send") say("approvalEmail")
            else say("approvalTool", tool)
        "email_review_closed" -> say("emailExpired")
        "approval_review" -> say("approvalReview", tool, notice.text("reason"))
        "approval_review_unavailable" -> say("approvalReviewUnavailable", tool)
        "approval_review_unreliable" -> say("approvalReviewUnreliable", tool)
        "approval_ticket" -> say("approvalTicket")
        "deepcrm_approval" -> say("deepcrmApproval", tool)
        "deepcrm_confirm" -> say("deepcrmConfirm", tool)
        "access" -> say("access", notice.text("resourceRef"), notice.text("operation"))
        "budget" -> budgetNotice(notice)
        else -> null
    }
}

private fun PageCopy.budgetNotice(notice: JSONObject): String? {
    val reason = notice.text("reason")
    val partial = notice.optBoolean("partial")
    if (reason == "root_allowance") {
        val key = if (notice.optBoolean("rootInputAllowanceDenied")) "root_input_allowance"
        else "root_allowance_exhausted"
        return noticeKeys[key]?.let { "⚠️ " + invoke(it) }
    }
    val next = when (notice.text("continuation")) {
        "auto" -> say("continueAuto", notice.optInt("part", 1))
        "reply" -> say("continueReply")
        else -> say(if (partial) "continuePartial" else "continueEmpty")
    }
    if (reason == "org_budget_blocked") return say(if (partial) "orgPartial" else "orgEmpty", next)
    fun counted(field: String) = say(reason, NumberFormat.getIntegerInstance(locale).format(notice.optLong(field)))
    val limit = when (reason) {
        "iteration_limit" -> counted("iterations")
        "tool_call_limit" -> counted("toolCalls")
        "time_limit" -> counted("seconds")
        "token_limit" -> counted("tokens")
        "cost_limit", "repeated_tool_calls" -> say(reason)
        else -> return null
    }
    return say(if (partial) "budgetPartial" else "budgetEmpty", limit, next)
}

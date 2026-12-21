package works.nessie.chat

import org.json.JSONObject

// A lost response, a throttled write and a replay conflict all leave the
// original attempt in charge. Re-read its receipt before offering another send.
internal fun mailSendRejected(status: Int?, code: String?, retrying: Boolean): Boolean =
    !retrying && status != null && status in 400..499 && status !in setOf(408, 429) &&
        code !in setOf("DELIVERY_UNKNOWN", "SEND_KEY_REUSED")

internal fun JSONObject.hasMailSendReceipt() =
    text("actionId").isNotEmpty() || optJSONObject("outgoing") != null

internal suspend fun PageSession.readMailSendAction(account: AndroidMailAccount, actionId: String): JSONObject {
    val path = segment(actionId)
    check(path.isNotEmpty())
    return get("$MAIL_API/send-actions/$path").also {
        check(it.id == actionId && it.text("source") == account.source && it.text("connectionId") == account.id)
    }
}

internal suspend fun PageSession.recoverMailSendReceipt(
    account: AndroidMailAccount, receipt: JSONObject,
): JSONObject {
    if (receipt.text("actionId").isNotEmpty()) return receipt
    val actionId = receipt.optJSONObject("outgoing")?.text("draftId").orEmpty()
    if (actionId.isEmpty()) return receipt
    // Provider sends use the draft action ID even when the POST response is lost.
    val action = readMailSendAction(account, actionId)
    val state = action.text("state")
    if (state != "draft") {
        receipt.put("actionId", actionId).put("status", state)
            .put("undoUntil", parseTime(action.text("sendAfter"))?.time ?: 0L)
    }
    return receipt
}

internal fun JSONObject.mailProviderDraftId(routeDraftId: String): String =
    mailProviderDraftId(optString("draftId").takeIf { has("draftId") }, routeDraftId)

internal fun mailProviderDraftId(savedDraftId: String?, routeDraftId: String): String =
    savedDraftId ?: routeDraftId

internal fun JSONObject.matchesEditableMailDraft(draftId: String, accountId: String): Boolean {
    val action = optJSONObject("action") ?: return false
    return action.id == draftId && action.text("connectionId") == accountId && action.text("state") == "draft"
}

internal fun JSONObject.mailSourceMessage(thread: String, reply: String, original: JSONObject?): JSONObject {
    check(id == thread)
    val sourceId = original?.id.orEmpty().ifEmpty { reply }
    val messageId = original?.text("messageId").orEmpty()
    val messages = rows("messages")
    return checkNotNull(
        if (sourceId.isEmpty() && messageId.isEmpty()) messages.lastOrNull()
        else messages.firstOrNull { matchesMailSource(sourceId, messageId, it.id, it.text("messageId")) },
    )
}

internal fun matchesMailSource(sourceId: String, messageId: String, candidateId: String, candidateMessageId: String) =
    (sourceId.isEmpty() || candidateId == sourceId) && (messageId.isEmpty() || candidateMessageId == messageId)

internal suspend fun loadMailComposeSeed(
    session: PageSession, account: AndroidMailAccount, receipt: JSONObject,
    draftRoute: String, thread: String, reply: String, folder: String?,
): Pair<JSONObject, JSONObject?> {
    val form = receipt.optJSONObject("form")
    // Delivery can consume the provider draft. The frozen request or action
    // receipt must be resolved before admitting an editable form again.
    if (receipt.hasMailSendReceipt()) return (form ?: JSONObject()) to null
    val draftId = receipt.mailProviderDraftId(draftRoute)
    val draft = if (draftId.isNotEmpty()) {
        val path = segment(draftId)
        check(path.isNotEmpty())
        session.get("${account.endpoint}/drafts/$path").also {
            check(it.matchesEditableMailDraft(draftId, account.id))
        }
    } else null
    val message = if (thread.isNotEmpty()) {
        val path = segment(thread)
        check(path.isNotEmpty())
        val source = session.get(clientsQuery("${account.endpoint}/threads/$path", mapOf("folder" to folder)))
        source.mailSourceMessage(thread, reply, form?.optJSONObject("original"))
    } else null
    return (form ?: draft ?: JSONObject()) to message
}

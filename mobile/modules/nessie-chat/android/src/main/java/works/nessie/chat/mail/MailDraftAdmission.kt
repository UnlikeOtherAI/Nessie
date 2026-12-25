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
    val actionId = receipt.optJSONObject("outgoing")?.text("draftId").orEmpty().ifEmpty {
        // The provider locks an in-flight replacement before touching Gmail.
        // Check for an unconfirmed update even if the app closed during PATCH.
        receipt.text("verifyUpdate").takeIf {
            account.source == "gmail" && it == receipt.text("draftId")
        }.orEmpty()
    }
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

internal data class MailComposeSeed(
    val form: JSONObject, val receipt: JSONObject, val source: JSONObject? = null,
    val unsupportedFiles: List<JSONObject>? = null, val proposal: MailProposal? = null,
    val unsupportedReason: String = "", val people: List<MailContact> = emptyList(),
    /** Names the provider's draft exactly as it was read. */
    val fingerprint: String = "",
)

internal fun verifyMissingGmailAction(source: String, failure: String, reason: String?) =
    source == "gmail" && (failure == "HTTP_404" || (failure == "HTTP_502" && reason == "PROVIDER_FAILED"))

internal fun canEditGmailDraft(editable: Boolean, fingerprints: List<String>): Boolean =
    editable && fingerprints.none(String::isBlank)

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
): MailComposeSeed {
    val form = receipt.optJSONObject("form")
    // Delivery can consume the provider draft. The frozen request or action
    // receipt must be resolved before admitting an editable form again.
    if (receipt.hasMailSendReceipt()) return MailComposeSeed(form ?: JSONObject(), receipt)
    val proposal = session.mailProposal(account, folder, thread)
    val draftId = receipt.mailProviderDraftId(draftRoute)
    val draft = if (draftId.isNotEmpty()) {
        val path = segment(draftId)
        check(path.isNotEmpty())
        val live = try {
            session.get("${account.endpoint}/drafts/$path")
        } catch (failure: PageFailure) {
            // A discarded Gmail action can outlive its provider draft. Only
            // its scoped status can distinguish that case from an ordinary 404.
            if (!verifyMissingGmailAction(account.source, failure.code, failure.detail?.text("code"))) throw failure
            val state = session.readMailSendAction(account, draftId).text("state")
            if (state !in setOf("discarded", "update_unknown")) throw failure
            return MailComposeSeed(JSONObject(), receipt.put("actionId", draftId).put("status", state))
        }
        val action = live.getJSONObject("action")
        check(action.id == draftId && action.text("connectionId") == account.id)
        val state = action.text("state")
        // Sent, held or still being restored: what became of it is shown, not an editor that could send it again.
        if (state != "draft") {
            check(state.isNotEmpty())
            return MailComposeSeed(JSONObject(), receipt.put("actionId", draftId).put("status", state))
        }
        // Validate the provider's representation even when local edits exist.
        // A missing fingerprint would otherwise turn a retained file into a removal.
        if (account.source == "gmail") {
            val files = live.rows("attachments")
            if (!canEditGmailDraft(live.optBoolean("editable"), files.map { it.text("fingerprint") })) {
                return MailComposeSeed(JSONObject(), receipt, unsupportedFiles = files,
                    unsupportedReason = live.text("unsupportedReason"))
            }
        }
        live
    } else null
    if (proposal != null) return MailComposeSeed(form ?: draft ?: proposal.fields, receipt, proposal = proposal)
    var people = emptyList<MailContact>()
    val message = if (thread.isNotEmpty()) {
        val path = segment(thread)
        check(path.isNotEmpty())
        val source = session.get(clientsQuery("${account.endpoint}/threads/$path", mapOf("folder" to folder)))
        people = source.rows("messages").mailCorrespondents()
        source.mailSourceMessage(thread, reply, form?.optJSONObject("original"))
    } else null
    return MailComposeSeed(form ?: draft ?: JSONObject(), receipt, message, people = people,
        fingerprint = draft?.obj("action")?.text("contentFingerprint").orEmpty())
}

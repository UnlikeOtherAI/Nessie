package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal data class InboxAnnotationsData(
    val records: JSONObject?, val services: JSONObject?, val suggestions: JSONObject?,
)

@Composable
internal fun readInboxAnnotations(
    session: PageSession, base: String, actions: PageActions, liveVersion: Int = 0,
): InboxAnnotationsData {
    val v = actions.version + liveVersion
    val records = readPageWithPolicy("$base/records", v, clearOnAccessLoss = true) { session.get("$base/records") }
    val services = readPageWithPolicy("$base/service-requests", v, clearOnAccessLoss = true) { session.get("$base/service-requests") }
    val suggestions = readPageWithPolicy("$base/crm-suggestions", v, clearOnAccessLoss = true) { session.get("$base/crm-suggestions") }
    return InboxAnnotationsData(records.value, services.value, suggestions.value)
}

/** The outreach batch and the Outbox item behind this conversation; silent when there is none or it may not be read. */
@Composable
internal fun InboxConversationDoorways(session: PageSession, conversation: String, actions: PageActions) {
    val batches = clientsQuery("/api/v1/comms/outreach/batches", mapOf("conversationId" to conversation))
    val outreach = readPageWithPolicy(batches, actions.version, clearOnAccessLoss = true) { session.get(batches) }
    outreach.value?.rows("rows")?.firstOrNull()?.let { batch ->
        NessieLink(session.inbox("doorways.sentIn") + " " + batch.text("name"), onClick = {
            session.open("/comms/outreach/batches/" + segment(batch.id))
        })
    }
    val items = clientsQuery("/api/v1/comms/outbox/items", mapOf("conversationId" to conversation))
    val outbox = readPageWithPolicy(items, actions.version, clearOnAccessLoss = true) { session.get(items) }
    val sent = outbox.value?.rows("items")?.firstOrNull() ?: return
    val request = sent.text("requestTitle")
    if (request.isEmpty() || sent.obj("sent").text("conversationId") != conversation) return
    NessieLink(session.inbox("doorway.sentFrom", "request" to request), onClick = {
        session.open("/comms/outbox/" + segment(sent.id) + "?view=sent")
    })
}

@Composable
internal fun InboxReaderAnnotations(
    session: PageSession, base: String, messageId: String, actions: PageActions,
    annotations: InboxAnnotationsData, contact: JSONObject? = null,
) {
    annotations.records?.let { data ->
        val flags = data.optJSONArray("flaggedMessageIds")
        if ((0 until (flags?.length() ?: 0)).any { flags?.optString(it) == messageId }) {
            PageNote(session.inbox("records.flagged"))
        }
        data.rows("records").filter { it.text("inboundMessageId") == messageId }.forEach { record ->
            InboxRecordLine(session, record, actions)
        }
    }
    annotations.services?.rows("requests")?.filter { it.text("inboundMessageId") == messageId }?.forEach { request ->
        val activity = request.obj("activity")
        val endpoint = segment(activity.text("endpointId"))
        val thread = activity.text("threadId")
        val title = request.text("serviceName") + " · " + session.inbox("services.request.status." + request.text("status"))
        if (endpoint.isNotEmpty() && thread.isNotEmpty()) PageButton(title) {
            session.open(clientsQuery("/comms/accounts/$endpoint/activity", mapOf("thread" to thread)))
        } else PageNote(title)
    }
    annotations.suggestions?.rows("suggestions")?.filter {
        it.text("messageId") == messageId && it.text("status") != "cancelled"
    }?.forEach { item ->
        InboxSuggestionRow(session, base, item, contact, actions)
    }
}

@Composable
internal fun InboxDraftApproval(session: PageSession, base: String, actions: PageActions) {
    var open by remember(base) { mutableStateOf(false) }
    PageButton(session.inbox(if (open) "close" else "agentLine.review"), actions.busy == null) { open = !open }
    if (!open) return
    val path = "$base/draft-approval"
    val review = readPage(path, actions.version) { session.get(path) }
    if (review.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
    val draft = review.value ?: return
    NessieSection(title = session.inbox("composer.emailDraft")) {
        FrozenMail(session, draft, formatted = false)
        if (!review.failed && draft.text("status") == "pending" && draft.hasCardId("approvalId")) {
            val valid = draft.text("text").isNotBlank() && draft.cardStrings("to").any(String::isNotBlank)
            InboxApprovalButtons(session, draft.text("approvalId"), "composer.send", actions, valid) { open = false }
        }
    }
}

@Composable
internal fun InboxApprovalButtons(
    session: PageSession, id: String, acceptKey: String, actions: PageActions,
    canApprove: Boolean = true, failure: String = "tickets.retry", done: () -> Unit = {},
) {
    if (segment(id).isEmpty()) return
    for ((key, resolution) in listOf(acceptKey to "approved", "records.cancel" to "rejected")) {
        PageButton(session.inbox(key), actions.busy == null && (resolution == "rejected" || canApprove)) {
            actions.submit("approval", session.inbox(failure)) {
                session.post("/api/v1/workflows/approvals/${segment(id)}/resolve", JSONObject().put("resolution", resolution))
                done()
                actions.refresh()
            }
        }
    }
}

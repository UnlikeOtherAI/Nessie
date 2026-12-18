package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal data class InboxAnnotationsData(
    val records: JSONObject?, val services: JSONObject?, val suggestions: JSONObject?,
)

@Composable
internal fun readInboxAnnotations(session: PageSession, base: String, actions: PageActions): InboxAnnotationsData {
    val records = readPage("$base/records", actions.version) { session.get("$base/records") }
    val services = readPage("$base/service-requests", actions.version) { session.get("$base/service-requests") }
    val suggestions = readPage("$base/crm-suggestions", actions.version) { session.get("$base/crm-suggestions") }
    return InboxAnnotationsData(records.value, services.value, suggestions.value)
}

@Composable
internal fun InboxReaderAnnotations(
    session: PageSession, messageId: String, actions: PageActions, annotations: InboxAnnotationsData,
) {
    annotations.records?.let { data ->
        val flags = data.optJSONArray("flaggedMessageIds")
        if ((0 until (flags?.length() ?: 0)).any { flags?.optString(it) == messageId }) {
            PageNote(session.inbox("records.flagged"))
        }
        data.rows("records").filter { it.text("inboundMessageId") == messageId }.forEach { record ->
            val value = record.obj("value")
            val proposal = record.obj("proposal")
            val state = record.text("status")
            val phase = if (state == "applied") "done" else "proposed"
            val client = proposal.text("clientLabel").ifEmpty { session.inbox("records.thisClient") }
            val body = when (value.text("kind")) {
                "stage" -> session.inbox("records.stage.$phase", "client" to client, "stage" to value.text("stage"))
                "follow_up" -> session.inbox("records.followUp.$phase", "client" to client, "title" to value.text("title"),
                    "assignee" to proposal.text("assigneeName"), "date" to value.text("dueDate"))
                "outcome" -> session.inbox("records.outcome",
                    "outcome" to session.inbox("records.outcomes." + value.text("outcome")))
                "notify" -> session.inbox("records.notify",
                    "reason" to session.inbox("records.notifyReasons." + value.text("reason")))
                "return_at" -> session.inbox(if (state == "woke") "records.returned" else "records.returnAt",
                    "time" to session.copy.date(value.text("at")))
                else -> session.inbox("records.note")
            }
            PageNote(body)
            PageNote(session.inbox("records.status.$state"))
            val approval = record.text("approvalId")
            if (state == "awaiting_approval" && record.optBoolean("canDecide") && approval.isNotEmpty() &&
                (value.text("kind") != "follow_up" || proposal.text("assigneeName").isNotEmpty())) {
                InboxApprovalButtons(session, approval, "records.approve", actions)
            }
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
        val name = item.text("displayName")
        val status = item.text("status")
        PageNote(when (status) {
            "created" -> session.inbox("crmSuggestions.added", "name" to name)
            "unknown" -> session.inbox("crmSuggestions.notConfirmed", "name" to name)
            else -> name
        })
        if (status == "unknown") {
            val target = when (item.text("kind")) {
                "business" -> "/comms/businesses"
                "location" -> "/comms/locations"
                else -> clientsQuery("/comms/customers", mapOf("view" to "people", "q" to name))
            }
            PageButton(session.inbox(if (target.contains("/customers")) "crmSuggestions.findPerson" else "crmSuggestions.openRecords")) {
                session.open(target)
            }
        }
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
        PageNote(draft.text("mailboxAddress"))
        for (field in listOf("to", "cc", "bcc")) {
            val addresses = draft.optJSONArray(field)
            val recipients = (0 until (addresses?.length() ?: 0)).mapNotNull { addresses?.optString(it) }
            if (recipients.isNotEmpty()) PageNote(session.inbox("mail.$field") + " · " + recipients.joinToString(", "))
        }
        PageNote(draft.text("subject"))
        PageNote(draft.text("text"))
        draft.rows("attachments").forEach { PageNote(it.text("name")) }
        draft.rows("coveredEmails").forEach { PageNote(it.text("subject") + " · " + session.copy.date(it.text("occurredAt"))) }
        if (draft.text("status") == "pending") {
            InboxApprovalButtons(session, draft.text("approvalId"), "composer.send", actions) { open = false }
        }
    }
}

@Composable
private fun InboxApprovalButtons(
    session: PageSession, id: String, acceptKey: String, actions: PageActions, done: () -> Unit = {},
) {
    if (segment(id).isEmpty()) return
    for ((key, resolution) in listOf(acceptKey to "approved", "records.cancel" to "rejected")) {
        PageButton(session.inbox(key), actions.busy == null) {
            actions.submit("approval", session.inbox("tickets.retry")) {
                session.post("/api/v1/workflows/approvals/${segment(id)}/resolve", JSONObject().put("resolution", resolution))
                done()
                actions.refresh()
            }
        }
    }
}

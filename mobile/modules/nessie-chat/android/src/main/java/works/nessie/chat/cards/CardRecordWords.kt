package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject

/** The proposal in one sentence, and where it stands or why a settled one did not happen. */
@Composable
internal fun RecordApprovalWords(card: ConversationCard, record: JSONObject) {
    val value = record.obj("value")
    val proposal = record.obj("proposal")
    val state = record.text("status")
    val done = state == "applied"
    val client = proposal.text("clientLabel").ifEmpty { card.t("this client") }
    val what = if (record.text("kind") == "stage") {
        val from = proposal.text("currentStage")
        when {
            done -> card.t("Moved %1$@ to “%2$@”", client, value.text("stage"))
            from.isNotEmpty() -> card.t(
                "proposes moving %1$@ from “%2$@” to “%3$@”", client, from, value.text("stage"))
            else -> card.t("proposes moving %1$@ to “%2$@”", client, value.text("stage"))
        }
    } else {
        card.t(if (done) "Next step created for %1$@: “%2$@”, assigned to %3$@, due %4$@"
            else "proposes a next step for %1$@: “%2$@”, assigned to %3$@, due %4$@",
            client, value.text("title"),
            proposal.text("assigneeName").ifEmpty { card.t("a person whose name could not be read") },
            card.session.dueDay(value.text("dueDate")))
    }
    CardText(if (done) what else card.t("%1$@: %2$@", record.obj("agent").text("name"), what))
    val waiting = state == "awaiting_approval"
    if (waiting) CardText(card.t("Agent suggestion based on the customer’s message."))
    val standing = when (state) {
        "awaiting_approval" -> card.t(if (record.optBoolean("canDecide")) "Waiting for a person"
            else "Waiting for a person who answers this channel")
        "declined", "expired", "failed" -> card.t(recordFailure(record.text("failureReason").ifEmpty { state }))
        else -> ""
    }
    if (standing.isNotEmpty()) CardText(standing)
    if (waiting && record.optBoolean("canDecide") && record.text("kind") == "follow_up" &&
        proposal.text("assigneeName").isBlank()) {
        CardText(card.t("The assignee’s name could not be read, so this cannot be approved here."))
    }
}

private fun recordFailure(reason: String) = when (reason) {
    "person_required" -> "Only a person can apply this, so nothing was applied."
    "other_team" -> "It was approved from another team, so nothing was applied."
    "presser_not_on_channel" -> "The person who approved does not answer this channel, so nothing was applied."
    "malformed" -> "The proposal could not be read, so nothing was applied."
    "no_record" -> "The customer is no longer linked to a client record, so nothing was applied."
    "no_stage_field" -> "The client record has no stage to change."
    "unknown_stage" -> "The client record has no stage with that name."
    "crm_confirmation" -> "The CRM did not confirm the change. Check the client record."
    "record_changed" -> "The conversation now points at a different client record, so nothing was applied."
    "cancelled", "declined" -> "A person cancelled it."
    "expired" -> "Nobody decided within a day."
    else -> "The CRM refused the change. Check the client record."
}

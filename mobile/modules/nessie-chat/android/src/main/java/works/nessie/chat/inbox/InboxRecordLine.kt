package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

private val RECORD_FAILURES = setOf("person_required", "other_team", "presser_not_on_channel", "malformed",
    "no_record", "no_stage_field", "unknown_stage", "crm_confirmation", "record_changed", "cancelled", "expired")

/** A next step's due day, which is a calendar date rather than a moment. */
internal fun PageSession.dueDay(day: String): String = runCatching {
    val zone = TimeZone.getTimeZone("UTC")
    val date = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = zone }.parse(day)!!
    DateFormat.getDateInstance(DateFormat.MEDIUM, copy.locale).apply { timeZone = zone }.format(date)
}.getOrDefault(day)

/** Where the client record a proposal names lives, or nothing when the entry names none. */
internal fun proposalRecordPath(proposal: JSONObject): String? = proposal.optJSONObject("clientRecord")?.let { target ->
    "/comms/records/" + listOf("provider", "teamId", "objectId", "recordId")
        .joinToString("/") { segment(target.text(it)) }
}

/** What an agent recorded for one customer message: who, what, where it stands and why it did not happen. */
@Composable
internal fun InboxRecordLine(session: PageSession, record: JSONObject, actions: PageActions) {
    val value = record.obj("value")
    val proposal = record.obj("proposal")
    val state = record.text("status")
    val kind = value.text("kind")
    val phase = if (state == "applied") "done" else "proposed"
    val client = proposal.text("clientLabel").ifEmpty { session.inbox("records.thisClient") }
    val what = when (kind) {
        "stage" -> if (phase == "proposed" && proposal.text("currentStage").isNotEmpty()) {
            session.inbox("records.stageFrom", "client" to client, "from" to proposal.text("currentStage"),
                "to" to value.text("stage"))
        } else session.inbox("records.stage.$phase", "client" to client, "stage" to value.text("stage"))
        "follow_up" -> session.inbox("records.followUp.$phase", "client" to client, "title" to value.text("title"),
            "assignee" to proposal.text("assigneeName").ifEmpty { session.inbox("records.unknownAssignee") },
            "date" to session.dueDay(value.text("dueDate")))
        "outcome" -> session.inbox("records.outcome",
            "outcome" to session.inbox("records.outcomes." + value.text("outcome")))
        "notify" -> session.inbox("records.notify",
            "reason" to session.inbox("records.notifyReasons." + value.text("reason")))
        "return_at" -> session.inbox(if (state == "woke") "records.returned" else "records.returnAt",
            "time" to session.copy.date(value.text("at")))
        else -> session.inbox("records.note")
    }
    // A person applied it: the line says what happened, not what the agent asked.
    PageNote(if (state == "applied" && kind in setOf("stage", "follow_up")) what
        else session.inbox("records.by", "agent" to record.obj("agent").text("name"), "what" to what))
    val approval = record.text("approvalId")
    val waiting = state == "awaiting_approval" && approval.isNotEmpty()
    val decidable = record.optBoolean("canDecide")
    val trouble = state in setOf("failed", "expired", "declined")
    if (waiting) PageNote(session.inbox("records.suggestion"))
    if (state !in setOf("applied", "scheduled", "woke") && !trouble) {
        PageNote(session.inbox(if (waiting && !decidable) "records.waitingForResponder" else "records.status.$state"))
    }
    if (trouble) {
        val reason = record.text("failureReason").ifEmpty { state }
        PageNote(session.inbox("records.failures." + if (reason in RECORD_FAILURES) reason else "crm_refused"))
        val path = proposalRecordPath(proposal)
        if (path != null && state != "declined") PageButton(session.inbox("records.openRecord")) { session.open(path) }
    }
    if (waiting && decidable) {
        if (kind != "follow_up" || proposal.text("assigneeName").isNotEmpty()) {
            InboxApprovalButtons(session, approval, "records.approve", actions, failure = "records.decideError")
        } else PageNote(session.inbox("records.assigneeUnknown"))
    }
}

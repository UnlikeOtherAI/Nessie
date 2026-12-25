package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val help = mapOf("schedule" to "manualHelp", "editSchedule" to "editHelp", "postScheduled" to "postHelp",
    "stopSchedule" to "cancelHelp", "skipSchedule" to "skipHelp", "pauseSchedule" to "pauseHelp", "resumeSchedule" to "resumeHelp")

@Composable
internal fun CashPlanEditor(
    address: CashPlanAddress, action: String, row: JSONObject, account: JSONObject?,
    valid: () -> Boolean, refresh: () -> Unit,
) {
    val session = address.session
    var draft by remember { mutableStateOf(CashPlanDraft.initial(action, row, account)) }
    val start = remember { draft }
    FinanceUnsaved(draft != start)
    if (!draft.fresh(row)) {
        NessieErrorState(session.cashText("conflict"), onRetry = refresh)
        return
    }
    NessieSection(title = session.planAction(action)) {
        if (row.id.isNotEmpty()) NessieValueRow(row.text("title"), row.text("nextDate"))
        if (action == "archiveTemplate") NessieNotice(session.cashText("template.archiveHelp"))
        help[action]?.let { NessieNotice(session.cashText("schedule.$it")) }
        if (draft.financial) {
            if (draft.template || action == "schedule") {
                val kinds = if (draft.template) listOf("income", "expense", "transfer") else listOf("entry", "transfer")
                PlanPicker(session, if (draft.template) "templateKind" else "scheduleKind", draft.kind,
                    kinds.map { it to "template.$it" }) { draft = draft.changeKind(it) }
            }
            if (draft.template) {
                NessieFormField(session.cashText("name"), isRequired = true) {
                    NessieTextField(draft.entry["name"], { draft = draft.copy(entry = draft.entry.change("name", it)) },
                        session.cashText("name"))
                }
            }
            CashEditorFields(session, draft.entry, valid(), { draft = draft.copy(entry = it) }, action)
            if (draft.recurring) CashRecurrence(session, draft) { draft = draft.copy(cadence = it) }
        } else if (action == "resumeSchedule" && row.text("nextDate") < row.obj("schedule").text("today")) {
            PlanPicker(session, "schedule.missed", draft.missed,
                listOf("review" to "schedule.review", "skip" to "schedule.skipMissed")) { draft = draft.copy(missed = it) }
        }
        val label = session.planAction(if (action == "use") draft.entry.action else action)
        CashSave(session, label, draft.command(), valid) { id ->
            session.open(when (action) {
                "use" -> CASH_ROOT + "transactions/" + id
                "createTemplate" -> CASH_ROOT + "templates/" + id
                "archiveTemplate" -> CASH_ROOT + "templates"
                "schedule" -> CASH_ROOT + "schedules/" + id
                else -> address.path
            })
        }
    }
}

@Composable
private fun PlanPicker(
    session: PageSession, label: String, value: String, options: List<Pair<String, String>>, change: (String) -> Unit,
) {
    NessieFormField(session.cashText(label), isRequired = true) {
        NessieSelect(session.cashText("choose"), value, change, options.map { NessieOption(it.first, session.cashText(it.second)) })
    }
}

@Composable
private fun CashRecurrence(session: PageSession, draft: CashPlanDraft, change: (CashCadence) -> Unit) {
    val cadence = draft.cadence
    PlanPicker(session, "unit", cadence.unit, CashCadence.units.map { it to it }) { change(cadence.copy(unit = it)) }
    NessieFormField(session.cashText("interval"), isRequired = true) {
        NessieTextField(cadence.interval, { change(cadence.copy(interval = it)) }, session.cashText("interval"))
    }
    if (cadence.unit in listOf("month", "year")) {
        PlanPicker(session, "schedule.shortMonth", cadence.shortMonth,
            listOf("lastDay" to "schedule.lastDay", "skip" to "schedule.skipShortMonth")) { change(cadence.copy(shortMonth = it)) }
    }
    NessieFormField(session.cashText("schedule.timeZone"), isRequired = true) {
        NessieTextField(cadence.zone, { change(cadence.copy(zone = it)) }, session.cashText("schedule.timeZone"))
    }
    NessieNotice(session.cashText("schedule.timeZoneHint"))
    PlanPicker(session, "schedule.endRule", cadence.end,
        listOf("never" to "schedule.neverEnd", "date" to "schedule.endByDate", "count" to "schedule.endByCount")) {
        change(cadence.copy(end = it))
    }
    when (cadence.end) {
        "date" -> FinanceDayInput(session, session.cashText("endsOn"), cadence.until, { change(cadence.copy(until = it)) })
        "count" -> NessieFormField(session.cashText("count"), isRequired = true) {
            NessieTextField(cadence.count, { change(cadence.copy(count = it)) }, session.cashText("count"))
        }
    }
    val dates = cadence.preview(draft.entry["date"], draft.row)
    if (dates.isNotEmpty()) NessieValueRow(session.cashText("schedule.occurrences"), dates.joinToString(" · "))
}

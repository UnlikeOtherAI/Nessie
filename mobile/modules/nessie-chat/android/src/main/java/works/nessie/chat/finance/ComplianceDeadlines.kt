package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

private fun JSONObject.reminders(): String {
    val days = optJSONArray("reminderDaysBefore") ?: return ""
    return (0 until days.length()).joinToString(", ") { days.optInt(it).toString() }
}

internal fun deadlineSaveFailure(key: String) = when (key) {
    "compliance.errors.unavailable", "compliance.errors.fetchFailed", "compliance.errors.adapterUnavailable" -> "employee.uncertain"
    else -> key
}

internal fun complianceDays(text: String): List<Int>? {
    if (text.isBlank()) return emptyList()
    val entries = text.split(',')
    if (entries.size > 12) return null
    return entries.map { it.trim().toIntOrNull()?.takeIf { day -> day in 0..365 } ?: return null }.distinct().sortedDescending()
}

@Composable
internal fun ComplianceDeadlines(desk: ComplianceScope) {
    val session = desk.session
    var editing by remember { mutableStateOf("") }
    val items = desk.read.dashboard.rows("obligations").sortedBy { it.text("dueDate") }
    NessieSection {
        NessieNotice(session.compliance("deadlines.intro"))
        if (desk.rows.isNotEmpty()) {
            NessieButton(session.compliance("actions.addDeadline"), { editing = "new" }, enabled = desk.enabled)
        }
        if (items.isEmpty()) NessieEmptyState(session.compliance("deadlines.emptyMobile"))
    }
    if (editing == "new") DeadlineForm(desk, null) { editing = "" }
    for (row in items) key(row.id) {
        NessieSection(title = row.text("title")) {
            DeadlineDetail(session, row)
            if (row.text("status") !in setOf("submitted", "dismissed")) {
                NessieButton(session.compliance("actions.markSubmitted"), {
                    desk.send("compliance/obligations/" + row.id, JSONObject().put("status", "submitted"), "deadlineUpdated", "PATCH")
                }, enabled = desk.enabled)
            }
            if (row.text("status") == "submitted") {
                NessieButton(session.compliance("actions.markNotSubmitted"), {
                    desk.send("compliance/obligations/" + row.id,
                        JSONObject().put("status", "upcoming"), "deadlineUpdated", "PATCH")
                }, enabled = desk.enabled)
            }
            NessieButton(session.compliance("actions.adjust"), { editing = row.id }, enabled = desk.enabled)
        }
        if (editing == row.id) key(row.text("updatedAt")) { DeadlineForm(desk, row) { editing = "" } }
    }
}

/** The authority's own name for the file, as the web's pill reads it. */
private fun exportLabel(session: PageSession, row: JSONObject): String {
    val code = row.text("exportFormat")
    val dialect = row.text("exportDialect")
    return when {
        dialect.isEmpty() -> session.compliance("formats.$code")
        dialect.uppercase().contains(code.uppercase()) -> dialect
        else -> dialect + " " + code.uppercase()
    }
}

@Composable
private fun DeadlineDetail(session: PageSession, row: JSONObject) {
    val due = row.text("dueDate")
    val statutory = row.text("statutoryDueDate")
    val days = row.reminders()
    val by = row.text("adjustedBy")
    val count = row.optLong("daysRemaining")
    val status = row.text("status")
    val countdown = when {
        status == "submitted" || status == "dismissed" -> session.compliance("status.$status")
        count == 0L -> session.compliance("countdown.today")
        else -> session.compliance(if (count < 0) "countdown.overdue" else "countdown.daysLeft", "count" to kotlin.math.abs(count))
    }
    val date = financeDay(due, session.copy.locale)
    NessieValueRow(row.text("entityName"), countdown)
    NessieValueRow(row.text("authority"), exportLabel(session, row))
    if (due == statutory) NessieNotice(session.compliance("deadlines.dueOn", "due" to date))
    else NessieNotice(session.compliance("deadlines.adjustedFrom", "due" to date,
        "statutory" to financeDay(statutory, session.copy.locale), "by" to if (by.isEmpty()) "" else session.compliance("adjustedBy.$by")))
    NessieNotice(session.compliance("deadlines.remindersList", "days" to days.ifEmpty { session.compliance("deadlines.noReminders") }))
    if (row.text("adjustmentReason").isNotEmpty()) NessieNotice(row.text("adjustmentReason"))
    if (row.text("notes").isNotEmpty()) NessieNotice(row.text("notes"))
}

private val categories = listOf("vat", "vat_ledger", "ec_sales", "intrastat", "einvoice", "cit", "cit_advance",
    "annual_accounts", "confirmation_statement", "beneficial_owner", "payroll", "payroll_annual", "saft_export", "dac8", "other")

@Composable
private fun DeadlineForm(desk: ComplianceScope, row: JSONObject?, cancel: () -> Unit) {
    val session = desk.session
    var entity by remember { mutableStateOf(desk.initial) }
    var due by remember { mutableStateOf(row?.text("dueDate") ?: desk.read.dashboard.text("asOfDate")) }
    var issue by remember { mutableStateOf("") }
    val values = remember {
        mutableStateMapOf("category" to "other", "exportFormat" to "portal", "cadence" to "one_off",
            "reminders" to (row?.reminders() ?: "30, 14, 7, 3, 1"), "adjustmentReason" to row?.text("adjustmentReason").orEmpty())
    }
    val typed = values.toMap() + mapOf("due" to due, "entity" to entity)
    val start = remember { typed }
    FinanceUnsaved(typed != start)
    fun save() {
        issue = ""
        val fields = values.mapValues { it.value.trim() }
        if (runCatching { LocalDate.parse(due) }.isFailure) { issue = "compliance.validation.invalidDate"; return }
        val reminders = complianceDays(fields["reminders"].orEmpty())
        if (reminders == null) { issue = "compliance.validation.invalidReminders"; return }
        val input = JSONObject().put("dueDate", due).put("reminderDaysBefore", JSONArray(reminders))
        if (row == null) {
            if (desk.rows.none { it.id == entity } || fields["title"].orEmpty().length !in 1..160 ||
                fields["authority"].orEmpty().length !in 1..120) { issue = "compliance.validation.requiredFields"; return }
            input.put("entityId", entity).put("source", "manual").put("periodKey", "custom")
            for (name in listOf("title", "authority", "category", "exportFormat", "cadence", "exportDialect", "notes")) {
                fields[name]?.takeIf { it.isNotEmpty() }?.let { input.put(name, it) }
            }
            desk.send("compliance/obligations", input, "deadlineCreated") { issue = it }
        } else {
            input.put("adjustedBy", "manual").put("adjustmentReason", fields["adjustmentReason"]?.ifEmpty { null } ?: JSONObject.NULL)
            desk.send("compliance/obligations/" + row.id, input, "deadlineUpdated", "PATCH") { issue = it }
        }
    }
    NessieSection(title = session.compliance(if (row == null) "deadlines.addTitle" else "actions.adjust")) {
        if (row == null) {
            ComplianceEntityPicker(desk, entity) { entity = it }
            ComplianceField(desk, "title", values, required = true)
            ComplianceField(desk, "authority", values, required = true)
        }
        FinanceDayInput(session, session.compliance("fields.dueDate"), due, { due = it }, enabled = desk.enabled)
        if (row == null) {
            ComplianceField(desk, "category", values, choices = categories, group = "categories")
            ComplianceField(desk, "exportFormat", values,
                choices = listOf("xml", "json", "csv", "txt", "sie4", "xbrl", "pdf", "portal", "none"), group = "formats")
            ComplianceField(desk, "cadence", values,
                choices = listOf("one_off", "monthly", "quarterly", "annual", "real_time", "event_driven"), group = "cadences")
            ComplianceField(desk, "exportDialect", values)
        }
        ComplianceField(desk, "reminders", values)
        ComplianceField(desk, if (row == null) "notes" else "adjustmentReason", values)
        if (issue.isNotEmpty()) NessieNotice(session.finance(issue))
        NessieButton(session.compliance(if (row == null) "actions.saveDeadline" else "actions.saveAdjustment"),
            ::save, variant = NessieButtonVariant.Primary, enabled = desk.enabled)
        NessieButton(session.finance("cancel"), cancel, enabled = desk.enabled)
    }
}

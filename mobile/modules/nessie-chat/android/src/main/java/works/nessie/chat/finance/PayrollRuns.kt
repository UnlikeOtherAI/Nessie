package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.payrollTitle(row: JSONObject) =
    (if (row.isNull("correctsPeriodId")) "" else payroll("correction") + " ") + payPeriod(row)

@Composable
internal fun PayrollTabs(scope: PayrollScope, path: String, keys: List<String>, selected: String, counts: Map<String, Int> = emptyMap()) {
    val tabs = keys.map { name ->
        val count = counts[name] ?: 0
        NessieTab(name, scope.label(name) + if (count > 0) " ($count)" else "")
    }
    val leave = financeLeave()
    NessieTabStrip(selected, { if (it != selected && scope.ready) leave { scope.open("$path?tab=$it") } }, tabs)
}

@Composable
internal fun PayrollRuns(scope: PayrollScope) {
    val session = scope.session
    val periods = scope.home.rows("periods")
    val add = scope.book.allows("period")
    val employers = scope.book.employers
    if (add && periods.isEmpty() && employers.isEmpty()) {
        NessieSection { PayrollEmployer(scope, "") {} }
        return
    }
    if (add) NessieSection {
        NessieButton(scope.label("startRun"), { scope.open("$RUNS_ROOT/new") }, variant = NessieButtonVariant.Primary)
    }
    PayrollTimeDoorway(scope)
    val tab = session.uri.getQueryParameter("tab") ?: "runs"
    val deferred = scope.home.rows("deferredPeople")
    val missing = scope.book.people.filter { it.rows("terms").isEmpty() }
    val queue = periods.filter { it.text("attention") in listOf("approve", "finish") }
    val count = deferred.size + missing.size + queue.size
    PayrollTabs(scope, STAFF_ROOT, listOf("runs", "attention"), tab, mapOf("attention" to count))
    val attention = tab == "attention"
    val multiple = periods.map { it.text("employerId") }.distinct().size > 1
    NessieSection {
        if (attention && count == 0) NessieEmptyState(scope.label("noAttention"))
        if (!attention && periods.isEmpty()) NessieEmptyState(scope.label("noRuns"))
        for (row in if (attention) queue else periods) {
            val company = if (multiple) employers.find { it.id == row.text("employerId") }?.text("legalName") else null
            val state = scope.label(row.text("status")) + " · " + financeDay(row.text("payOn"), session.copy.locale)
            val step = scope.label(if (row.text("attention") == "approve") "attentionApprove" else "attentionFinish")
            val subtitle = listOfNotNull(company, if (attention) step else state).joinToString(" · ")
            NessieListRow(session.payrollTitle(row), subtitle = subtitle, accessory = NessieRowAccessory.Chevron,
                onClick = { scope.open(RUNS_ROOT + "/" + row.id) })
        }
        if (attention) {
            for (row in deferred) {
                NessieListRow(payName(row) + " · " + session.payPeriod(row), subtitle = scope.label("payLater"),
                    accessory = NessieRowAccessory.Chevron, onClick = {
                        scope.open(RUNS_ROOT + "/" + row.text("periodId") + "/people/" + row.text("employeeId"))
                    })
            }
            for (row in missing) {
                NessieListRow(payName(row), subtitle = scope.label("needsTerms"), accessory = NessieRowAccessory.Chevron,
                    onClick = { scope.open(PEOPLE_ROOT + "/" + row.id) })
            }
        }
    }
    if (attention) PayrollInbox(scope, null)
}

@Composable
internal fun PayrollStart(scope: PayrollScope) {
    val uri = scope.session.uri
    val from = uri.getQueryParameter("from")?.lowercase()
    val person = uri.getQueryParameter("person")?.lowercase()
    val original = scope.home.rows("deferredPeople").find { it.text("periodId") == from && it.text("employeeId") == person }
    val rows = scope.book.employers
    var selected by remember { mutableStateOf("") }
    val company = original?.text("employerId") ?: rows.singleOrNull()?.id ?: selected
    val employer = rows.find { it.id == company }
    NessieSection(title = scope.label("startRun")) {
        when {
            from != null && (original == null || employer == null) -> NessieNotice(scope.label("notFound"))
            !scope.book.allows("period") -> NessieNotice(scope.label("denied"))
            else -> {
                if (original == null) PayrollEmployer(scope, selected) { selected = it }
                else {
                    NessieValueRow(scope.label("employer"), employer?.text("legalName").orEmpty())
                    NessieValueRow(scope.label("payNumber"), payName(original))
                }
                if (employer != null) key(company) { PayrollDates(scope, employer, original) }
            }
        }
    }
}

@Composable
private fun PayrollDates(scope: PayrollScope, employer: JSONObject, original: JSONObject?) {
    val inputs = remember { mutableStateMapOf<String, String>() }
    FinanceUnsaved(inputs.isNotEmpty())
    val session = scope.session
    val british = employer.text("country") == "GB"
    fun field(name: String) = inputs[name] ?: original?.text(name) ?:
        employer.obj("nextPeriod").text(if (name == "taxPayOn") "regularPayOn" else name)
    for (name in listOf("startOn", "endOn", "payOn")) {
        FinanceDayInput(session, scope.label(name), field(name), { inputs[name] = it },
            enabled = scope.ready && (original == null || name == "payOn"))
    }
    if (british) {
        FinanceDayInput(session, scope.label("taxPayOn"), field("taxPayOn"), { inputs["taxPayOn"] = it }, enabled = scope.ready)
        NessieNotice(scope.label("taxPayHelp"))
    }
    val currency = field("currency")
    if (original != null) NessieValueRow(scope.label("currency"), currency)
    else {
        val options = listOf(NessieOption("", scope.label("choose"))) + recordFinanceScales.keys.map { NessieOption(it, it) }
        scope.PaySelect("currency", currency, options) { inputs["currency"] = it }
    }
    val start = field("startOn")
    val end = field("endOn")
    val pay = field("payOn")
    val tax = field("taxPayOn")
    val enabled = scope.ready && start.isNotEmpty() && end >= start && pay.isNotEmpty() &&
        (!british || tax.isNotEmpty()) && currency in recordFinanceScales
    NessieButton(scope.label("startRun"), {
        if (enabled) {
            val command = JSONObject().put("action", "period").put("employerId", employer.id)
                .put("startOn", start).put("endOn", end).put("payOn", pay).put("currency", currency)
            if (british) command.put("taxPayOn", tax)
            if (original != null) command.put("deferredFrom", JSONObject()
                .put("periodId", original.text("periodId")).put("employeeId", original.text("employeeId")))
            scope.save(command) { scope.open("$RUNS_ROOT/$it") }
        }
    }, enabled = enabled, variant = NessieButtonVariant.Primary)
}

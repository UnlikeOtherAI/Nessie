package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun PayrollScope.worker(id: String) = "$runPath/people/$id"
internal fun PayrollScope.money(amount: String) = financeAmount(run, session.copy.locale, amount)
internal fun PayrollScope.person(field: String, id: String) = run.rows(field).find { it.text("employeeId") == id }

private fun PayrollScope.state(id: String): String {
    if (id in run.cardStrings("staleTermEmployeeIds")) return "staleRunTerms"
    val entry = person("entries", id)
    if (entry != null) return if (entry.obj("source").text("kind") == "calculated") "calculated" else "entered"
    if (correction) return "noAdjustment"
    if (person("excludedPeople", id) != null) return "excluded"
    val overlap = run.rows("overlappingPay").filter { it.text("employeeId") == id }
    if (overlap.any { it.optBoolean("reserved") }) return "payLater"
    return if (overlap.isEmpty()) "needsDetails" else "overlapAmounts"
}

@Composable
internal fun PayrollOriginal(scope: PayrollScope, needed: Boolean, content: @Composable (JSONObject) -> Unit) {
    if (scope.correction && needed) {
        val actions = rememberActions()
        FinanceRead(scope.session, actions, { scope.session.payrollRun(scope.run.getString("correctsPeriodId")) }) { data, _ ->
            content(data)
        }
    } else content(JSONObject())
}

@Composable
internal fun PayrollParticipants(scope: PayrollScope) {
    val run = scope.run
    PayrollOriginal(scope, scope.draft) { original ->
        val excluded = run.rows("excludedPeople")
        val known = run.rows("entries") + run.rows("outstandingPeople") + excluded
        val ids = known.map { it.text("employeeId") }.toSet()
        val people = known + original.rows("entries").filter { it.text("employeeId") !in ids }
        NessieSectionHeader(scope.label("peopleInRun"))
        if (people.isEmpty()) NessieEmptyState(scope.label("noEntries"))
        if (excluded.isNotEmpty()) NessieSection {
            NessieValueRow(scope.session.payCount("runPeopleCount", people.size), scope.session.payCount("leftOutCount", excluded.size))
        }
        for (row in people) key(row.text("employeeId")) {
            val id = row.text("employeeId")
            val state = scope.state(id)
            val entry = scope.person("entries", id)
            NessieSection {
                NessieListRow(payName(row), subtitle = scope.label(state), accessory = NessieRowAccessory.Chevron,
                    onClick = { scope.open(scope.worker(id)) })
                if (entry != null) {
                    NessieValueRow(scope.label("gross"), scope.money(entry.text("gross")))
                    NessieValueRow(scope.label("net"), scope.money(entry.text("net")))
                }
                if (state != "staleRunTerms") PayrollParticipation(scope, row)
            }
        }
    }
}

@Composable
internal fun PayrollParticipation(scope: PayrollScope, person: JSONObject, reviewed: JSONObject? = null) {
    if (!scope.draft || scope.correction || !scope.book.allows("participation")) return
    val id = person.text("employeeId")
    val excluding = reviewed != null || scope.person("excludedPeople", id) == null
    val title = scope.label(if (reviewed != null) "coveredBySlips" else if (excluding) "excludePerson" else "includePerson")
    var version by remember { mutableStateOf<Int?>(null) }
    var reason by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("") }
    FinanceUnsaved(version != null && (reason.isNotEmpty() || category.isNotEmpty()))
    if (version == null) {
        NessieButton(title, { version = scope.runVersion; reason = ""; category = "" }, enabled = scope.ready)
        return
    }
    if (version != scope.runVersion) NessieNotice(scope.label("changed"))
    else {
        if (excluding) {
            if (scope.person("entries", id) != null) NessieNotice(scope.label("removeAmounts"))
            if (reviewed != null) ReviewedPayslips(scope, reviewed)
            else {
                val options = listOf(NessieOption("", scope.label("choose")), NessieOption("notOwed", scope.label("notOwed")),
                    NessieOption("later", scope.label("payLater")))
                scope.PaySelect("reason", category, options) { category = it }
            }
        }
        scope.PayField("decisionNote", reason) { reason = it }
        NessieButton(title, {
            if (version == scope.runVersion) {
                val command = scope.target("participation").put("employeeId", id).put("termId", person.text("termId"))
                    .put("excluded", excluding).put("reason", reason.trim())
                if (excluding) command.put("category", if (reviewed == null) category else "notOwed")
                if (reviewed != null) command.put("reviewedPay", reviewed)
                scope.save(command) { version = null }
            }
        }, enabled = scope.ready && validSetupText(reason, 250) && (!excluding || reviewed != null || category.isNotEmpty()),
            variant = NessieButtonVariant.Primary)
    }
    NessieButton(scope.label("cancel"), { version = null }, enabled = scope.ready)
}

@Composable
internal fun ReviewedPayslips(scope: PayrollScope, review: JSONObject) {
    review.cardStrings("entryIds").forEachIndexed { index, id ->
        NessieListRow(scope.session.payroll("reviewedSlip", "number" to index + 1), accessory = NessieRowAccessory.Chevron,
            onClick = { scope.open("$STAFF_ROOT/payslips/$id") })
    }
}

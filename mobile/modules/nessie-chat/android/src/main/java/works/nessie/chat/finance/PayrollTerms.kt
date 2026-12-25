package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayrollTerms(scope: PayrollScope, person: JSONObject) {
    val path = PEOPLE_ROOT + "/" + person.id
    val session = scope.session
    val runs = scope.book.access.optBoolean("runsVisible") && scope.home.optBoolean("runsVisible")
    val terms = person.rows("terms")
    val mode = session.uri.getQueryParameter("change")
    if (scope.book.allows("terms")) {
        if (mode != null) TermsEditor(scope, person, mode == "terms" && terms.isNotEmpty(), runs)
        else NessieSection {
            scope.Link("changeTerms", "$path?change=dated")
            if (terms.isNotEmpty()) scope.Link("termsFix", "$path?change=terms")
        }
    }
    val review = session.uri.getQueryParameter("reviewTerm")?.lowercase()
    terms.find { it.id == review }?.let { row ->
        val corrected = !row.isNull("replacesTermId")
        NessieSection(title = scope.label(if (corrected) "termsFixed" else "termsSaved")) {
            scope.Link("dismissTermsReview", path)
        }
        if (corrected && runs) PayrollImpact(scope, person.id, row, "") {}
    }
    NessieSectionHeader(scope.label("termsHistory"))
    if (terms.isEmpty()) NessieNotice(scope.label("needsTerms"))
    for (row in terms) key(row.id) {
        FinanceEmploymentTerms(session, row, emptyList())
        NessieSection {
            val corrected = !row.isNull("replacesTermId")
            val state = if (row.optBoolean("superseded")) "termsReplaced" else if (corrected) "termsCorrected" else "termsInEffect"
            NessieValueRow(scope.label("termsRecord"), scope.label(state))
            if (row.text("reason").isNotEmpty()) NessieValueRow(scope.label("termsReason"), row.text("reason"))
            if (corrected && runs) scope.Link("termsReviewRuns", path + "?reviewTerm=" + row.id)
        }
    }
}

@Composable
private fun TermsEditor(scope: PayrollScope, person: JSONObject, correction: Boolean, runs: Boolean) {
    val leave = financeLeave()
    val path = PEOPLE_ROOT + "/" + person.id
    val session = scope.session
    val active = person.rows("terms").filterNot { it.optBoolean("superseded") }.sortedByDescending { it.text("effectiveOn") }
    var selected by remember { mutableStateOf(active.firstOrNull()?.id.orEmpty()) }
    var date by remember { mutableStateOf(if (correction) active.firstOrNull()?.text("effectiveOn").orEmpty() else "") }
    val basis = active.find { if (correction) it.id == selected else it.text("effectiveOn") <= date }
    val original = basis?.text("effectiveOn").orEmpty()
    val outside = active.any {
        val day = it.text("effectiveOn")
        (day < original && date <= day) || (day > original && date >= day)
    }
    NessieSection(title = scope.label("whatHappened")) {
        if (active.isNotEmpty()) {
            val modes = listOf(NessieOption("dated", scope.label("termsDated")), NessieOption("terms", scope.label("termsFix")))
            scope.PaySelect("termsChangeType", if (correction) "terms" else "dated", modes) {
                leave { scope.open("$path?change=$it") }
            }
        }
        if (correction) {
            val options = active.map {
                NessieOption(it.id, financeDay(it.text("effectiveOn"), session.copy.locale) + " · " + it.text("jobTitle"))
            }
            scope.PaySelect("termToFix", selected, options) { id ->
                selected = id
                date = active.firstOrNull { it.id == id }?.text("effectiveOn").orEmpty()
            }
        }
        FinanceDayInput(session, scope.label("from"), date, { date = it }, enabled = scope.ready)
    }
    if (date.isNotEmpty()) {
        val employer = scope.book.employers.find { it.id == person.text("employerId") }
        val form: @Composable (() -> Boolean) -> Unit = { valid ->
            key(basis?.id) { TermFields(scope, person.id, basis ?: JSONObject(), employer, correction, date, valid) }
        }
        when {
            correction && (basis == null || outside) -> NessieNotice(scope.label("termsBoundary"))
            !correction && original == date -> NessieNotice(scope.label("termsDateInUse"))
            runs -> key(date, basis?.id) { PayrollImpact(scope, person.id, if (correction) basis else null, date, form) }
            else -> form(scope.current)
        }
    }
    NessieSection { scope.Link("cancel", path) }
}

@Composable
private fun TermFields(scope: PayrollScope, person: String, basis: JSONObject, employer: JSONObject?,
    correction: Boolean, date: String, valid: () -> Boolean) {
    val values = remember { mutableStateMapOf<String, String>() }
    FinanceUnsaved(values.any { it.value != basis.text(it.key) })
    fun value(key: String) = values[key] ?: basis.text(key)
    val locked = correction || employer != null
    val country = if (!correction && employer != null) employer.text("country") else value("country").uppercase()
    val currency = value("currency")
    val department = value("departmentId")
    val frequency = value("frequency")
    val amount = recordFinanceScales[currency]?.let { financeDecimal(value("basePay"), it) }
    val reason = values["reason"].orEmpty()
    val canSave = scope.ready && country.matches(Regex("[A-Z]{2}")) && amount != null &&
        frequency in listOf("weekly", "monthly") && validSetupText(value("jobTitle"), 150) && validSetupText(reason, 250)
    NessieSection {
        scope.PayField("jobTitle", value("jobTitle")) { values["jobTitle"] = it }
        if (locked) NessieValueRow(scope.label("countryCode"), country)
        else scope.PayField("countryCode", value("country")) { values["country"] = it }
        if (employer != null) {
            val options = mutableListOf(NessieOption("", scope.label("unassigned")))
            val rows = employer.rows("departments")
            val old = basis.text("departmentId")
            if (old.isNotEmpty() && rows.none { it.id == old }) options.add(NessieOption(old, basis.text("departmentName")))
            options.addAll(rows.map { NessieOption(it.id, it.text("name")) })
            scope.PaySelect("department", department, options, required = false) { values["departmentId"] = it }
        }
        val choose = NessieOption("", scope.label("choose"))
        if (correction) NessieValueRow(scope.label("currency"), currency)
        else scope.PaySelect("currency", currency, listOf(choose) + recordFinanceScales.keys.map { NessieOption(it, it) }) {
            values["currency"] = it
        }
        val periods = listOf("weekly", "monthly").map { NessieOption(it, scope.label(it)) }
        scope.PaySelect("frequency", frequency, listOf(choose) + periods) { values["frequency"] = it }
        scope.PayField("basePay", value("basePay")) { values["basePay"] = it }
        scope.PayField("termsReason", reason) { values["reason"] = it }
        NessieButton(scope.label(if (correction) "termsSaveRecord" else "saveTerms"), {
            if (canSave && valid()) {
                val command = JSONObject().put("action", "terms").put("employeeId", person).put("effectiveOn", date)
                    .put("jobTitle", value("jobTitle").trim()).put("country", country).put("currency", currency)
                    .put("frequency", frequency).put("basePay", amount).put("reason", reason.trim())
                if (employer != null) command.put("departmentId", if (department.isEmpty()) JSONObject.NULL else department)
                if (correction) command.put("replacesTermId", basis.id)
                scope.save(command, valid) { scope.open("$PEOPLE_ROOT/$person?reviewTerm=$it") }
            }
        }, enabled = canSave, variant = NessieButtonVariant.Primary)
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun FinancePayrollDetails(session: PageSession) {
    val actions = rememberActions()
    FinanceScreen(session, session.payroll("details.title"), actions) {
        FinanceRead(session, actions, {
            val data = session.financeRead("me/details")
            require(data.opt("available") is Boolean && data.getJSONArray("employments").length() ==
                data.rows("employments").size && data.rows("employments").all { job ->
                    financeId(job.id) && job.rows("requests").all { financeId(it.id) }
                })
            data
        }) { data, current ->
            if (!data.getBoolean("available")) NessieEmptyState(session.payroll("notFound"))
            else FinanceVerified(session, actions, data.text("verifiedUntil"), current) { valid ->
                for (job in data.rows("employments")) key(job.id) { FinanceEmployment(session, actions, job, valid) }
            }
        }
    }
}

@Composable
private fun FinanceEmployment(session: PageSession, actions: PageActions, job: JSONObject, current: () -> Boolean) {
    val requests = job.rows("requests")
    val categories = listOf("name", "tax", "other").filter { option ->
        requests.none { it.text("category") == option && it.isNull("decision") }
    }
    var editing by remember { mutableStateOf(false) }
    var uncertain by remember { mutableStateOf(false) }
    val ready = actions.busy == null && !uncertain
    fun send(path: String, body: JSONObject) {
        if (!current() || !ready) return
        actions.submitRecovering("payroll", { error ->
            if (error is PageFailure && error.code in listOf("HTTP_401", "HTTP_403", "HTTP_404", "HTTP_409")) {
                actions.refresh()
            }
            val message = financeFailure(error)
            uncertain = message == "employee.uncertain"
            session.finance(message)
        }) {
            session.post("$FINANCE_API/me/details/requests$path", body)
            actions.refresh()
        }
    }
    val number = job.text("employeeNumber")
    NessieSection(title = job.text("employer").ifEmpty { session.payroll("personNumber", "number" to number) }) {
        NessieValueRow(session.payroll("payNumber"), number)
        job.text("payslipName").takeIf { it.isNotEmpty() }?.let {
            NessieValueRow(session.payroll("details.category.name"), it)
        }
    }
    val term = job.optJSONObject("term")
    if (term == null) NessiePageMargin { NessieNotice(session.payroll("needsTerms")) }
    else FinanceEmploymentTerms(session, term, job.rows("tax"))
    if (categories.isNotEmpty()) {
        if (editing) PayrollCorrection(session, categories, ready, { editing = false }) { body ->
            send("", body.put("employeeId", job.id))
        } else NessiePageMargin {
            NessieButton(session.payroll("details.request"), { editing = true }, fullWidth = true, enabled = ready)
        }
    }
    if (uncertain) NessiePageMargin {
        NessieButton(session.finance("employee.check"), { actions.clearError(); actions.refresh() }, fullWidth = true)
    }
    if (requests.isNotEmpty()) NessieSectionHeader(session.payroll("details.requests"))
    for (request in requests) {
        FinanceChangeRequest(session, request)
        if (request.isNull("decision")) NessiePageMargin {
            NessieButton(session.payroll("details.withdraw"), {
                send("/" + job.id + "/" + request.id + "/withdraw", JSONObject())
            }, enabled = ready, fullWidth = true)
        }
    }
}

@Composable
internal fun FinanceEmploymentTerms(session: PageSession, term: JSONObject, tax: List<JSONObject>) {
    val locale = session.copy.locale
    NessieSection {
        NessieValueRow(session.payroll("from"), financeDay(term.text("effectiveOn"), locale))
        NessieValueRow(session.payroll("jobTitle"), term.text("jobTitle"))
        NessieValueRow(session.payroll("department"), term.text("departmentName").ifEmpty { session.payroll("unassigned") })
        NessieValueRow(session.payroll("basePay"), financeAmount(term, locale, term.text("basePay")))
        NessieValueRow(session.payroll("frequency"), session.payroll(term.text("frequency")))
        NessieValueRow(session.payroll("country"), term.text("country"))
    }
    if (tax.isNotEmpty()) NessieSection(title = session.payroll("details.tax")) {
        for (fact in tax) {
            val key = "payrollPolicy.fields." + term.text("country") + "." + fact.text("key")
            val raw = fact.opt("value") ?: continue
            val fallback = when (raw) {
                true -> session.payroll("details.yes")
                false -> session.payroll("details.no")
                else -> raw.toString()
            }
            val choice = "$key.choices.v" + raw.toString().replace('.', '_')
            val value = session.finance(choice).takeUnless { it == choice } ?: fallback
            val label = session.finance("$key.label").takeUnless { it == "$key.label" } ?: fact.text("label")
            NessieValueRow(label, value + " · " + financeDay(fact.text("effectiveOn"), locale))
        }
    }
}

@Composable
internal fun FinanceChangeRequest(session: PageSession, request: JSONObject) {
    val decision = request.text("decision").ifEmpty { "pending" }
    val locale = session.copy.locale
    NessieSection(title = session.payroll("details.category." + request.text("category"))) {
        request.text("correction").takeIf { it.isNotEmpty() }?.let {
            NessieValueRow(session.payroll("details.correction"), it)
        }
        request.text("effectiveOn").takeIf { it.isNotEmpty() }?.let {
            NessieValueRow(session.payroll("from"), financeDay(it, locale))
        }
        NessieValueRow(session.payroll("details.sentOn"), financeDay(request.text("requestedAt").take(10), locale))
        val resolved = request.text("resolvedAt").takeIf { it.isNotEmpty() }?.let { " · " + session.copy.date(it) }
        NessieValueRow(session.payroll("details.status"), session.payroll("details.decision.$decision") + resolved.orEmpty())
        request.text("declineReason").takeIf { it.isNotEmpty() }?.let {
            NessieValueRow(session.payroll("details.reason"), it)
        }
    }
}

@Composable
private fun PayrollCorrection(
    session: PageSession, categories: List<String>, ready: Boolean, cancel: () -> Unit, submit: (JSONObject) -> Unit,
) {
    var category by remember { mutableStateOf("") }
    var correction by remember { mutableStateOf("") }
    var day by remember { mutableStateOf("") }
    val key = remember(category, correction, day) { UUID.randomUUID().toString() }
    FinanceUnsaved(category.isNotEmpty() || correction.isNotEmpty() || day.isNotEmpty())
    NessiePageMargin {
        NessieFormField(session.payroll("details.whatChanged"), isRequired = true) {
            NessieSelect(session.finance("cash.choose"), category, { category = it },
                categories.map { NessieOption(it, session.payroll("details.category.$it")) }, enabled = ready)
        }
        NessieFormField(session.payroll("details.correction"), isRequired = true) {
            NessieTextArea(correction, { correction = it.take(500) }, session.payroll("details.correction"), enabled = ready)
        }
        FinanceOptionalDay(session, session.payroll("details.effectiveOptional"), day, ready) { day = it }
        NessieNotice(session.payroll("details.requestHelp"))
        NessieButton(session.payroll("details.send"), {
            val body = JSONObject().put("key", key).put("category", category).put("correction", correction.trim())
            if (day.isNotEmpty()) body.put("effectiveOn", day)
            submit(body)
        }, variant = NessieButtonVariant.Primary, fullWidth = true,
            enabled = ready && category in categories && correction.isNotBlank())
        NessieButton(session.copy("Cancel"), cancel, fullWidth = true, enabled = ready)
    }
}

@Composable
internal fun FinanceOptionalDay(
    session: PageSession, label: String, value: String, enabled: Boolean, change: (String) -> Unit,
) {
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false } }
    NessieSection {
        NessieSwitchRow(label, value.isNotEmpty(), { if (enabled) change(if (it) format.format(Date()) else "") })
        if (value.isNotEmpty()) {
            val date = runCatching { format.parse(value) }.getOrNull() ?: Date()
            LocalDateTimeRow(session.copy, label, date, { if (enabled) change(format.format(it)) })
        }
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayrollTimeDoorway(scope: PayrollScope, person: String? = null, period: String? = null) {
    val session = scope.session
    val fields = mapOf("person" to person.orEmpty(), "period" to period.orEmpty()).filterValues { it.isNotEmpty() }
    val path = clientsQuery("payroll/time", fields)
    val actions = rememberActions()
    FinanceRead(session, actions, {
        try {
            val data = session.financeRead(path)
            !data.getBoolean("own") && (period == null || data.obj("period").id == period) &&
                data.rows("people").any { person == null || it.id == person }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { false }
    }) { available, valid ->
        if (available) NessieSection {
            NessieListRow(session.timeText(if (person == null) "title" else "contractTime"), accessory = NessieRowAccessory.Chevron,
                onClick = { if (valid() && scope.ready) scope.open("/finance/live/$path") })
        }
    }
}

private suspend fun PageSession.inbox(person: String?, page: Int): JSONObject {
    val params = mapOf("employeeId" to person.orEmpty(), "page" to page.toString()).filterValues { it.isNotEmpty() }
    try {
        val data = financeRead(clientsQuery("payroll/detail-requests", params))
        val rows = data.getJSONArray("requests")
        data.getBoolean("more")
        require(rows.length() <= 25 && rows.rows().size == rows.length() && rows.rows().all {
            financeId(it.id) && financeId(it.text("employeeId")) && (person == null || it.text("employeeId") == person) &&
                it.text("category") in listOf("tax", "name", "other") && it.text("decision") in listOf("", "resolved", "declined", "withdrawn")
        })
        return data
    } catch (error: PageFailure) {
        if (error.code == "HTTP_403") return JSONObject()
        throw error
    }
}

@Composable
internal fun PayrollInbox(scope: PayrollScope, person: String?) {
    if (!scope.book.allows("terms")) return
    val session = scope.session
    var page by remember { mutableIntStateOf(1) }
    val actions = rememberActions()
    key(page) {
        FinanceRead(session, actions, { session.inbox(person, page) }, failureKey = { "financePayroll.unavailable" }) { inbox, valid ->
            val rows = inbox.rows("requests")
            if (!inbox.has("requests") || (rows.isEmpty() && page == 1)) return@FinanceRead
            NessieSection(title = scope.label("details.requests")) {
                if (person != null && rows.any { it.isNull("decision") }) NessieNotice(scope.label("details.reviewHelp"))
            }
            for (row in rows) key(row.id) {
                if (person == null) NessieSection {
                    NessieListRow(payName(row), accessory = NessieRowAccessory.Chevron, onClick = {
                        if (valid()) scope.open(PEOPLE_ROOT + "/" + row.text("employeeId") + "?tab=contract")
                    })
                }
                FinanceChangeRequest(session, row)
                if (person != null && row.isNull("decision")) Decision(scope, row, valid, actions::refresh)
            }
            val more = inbox.getBoolean("more")
            if (page > 1 || more) NessiePager(page, more, { if (valid() && page > 1) page-- }, { if (valid() && more) page++ })
        }
    }
}

@Composable
private fun Decision(scope: PayrollScope, row: JSONObject, valid: () -> Boolean, reload: () -> Unit) {
    var declining by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    FinanceUnsaved(declining && reason.isNotEmpty())
    val actions = rememberActions()
    val ready = actions.busy == null && scope.ready
    val person = row.text("employeeId")
    fun decide(decline: Boolean) {
        if (!valid() || !scope.current() || !ready || !scope.book.allows("terms")) return
        val command = JSONObject().put("decision", if (decline) "declined" else "resolved")
        if (decline) command.put("reason", reason.trim())
        actions.submitRecovering("decision", {
            val error = payrollFailure(it)
            if (valid() && error in listOf("changed", "notFound", "denied")) reload()
            scope.label(error)
        }) {
            scope.session.page("$FINANCE_API/payroll/detail-requests/$person/" + row.id, command)
            if (scope.current() && valid()) reload()
        }
    }
    NessieSection {
        val tax = row.text("category") == "tax"
        NessieButton(scope.label(if (tax) "details.reviewTax" else "details.reviewTerms"), {
            val mode = if (row.text("category") == "other") "&change=terms" else ""
            val tab = if (tax) "tax" else "contract"
            if (valid()) scope.open("$PEOPLE_ROOT/$person?tab=$tab$mode")
        }, enabled = ready)
        NessieButton(scope.label("details.resolve"), { decide(false) }, enabled = ready)
        if (declining) {
            val label = scope.label("details.reason")
            NessieFormField(label, isRequired = true) {
                NessieTextArea(reason, { reason = it }, label, enabled = scope.ready)
            }
            NessieButton(scope.label("details.decline"), { decide(true) }, variant = NessieButtonVariant.Primary,
                enabled = ready && validSetupText(reason, 500))
            NessieButton(scope.label("cancel"), { declining = false }, enabled = ready)
        } else NessieButton(scope.label("details.decline"), { declining = true }, enabled = ready)
        actions.error?.let { NessieNotice(it) }
    }
}

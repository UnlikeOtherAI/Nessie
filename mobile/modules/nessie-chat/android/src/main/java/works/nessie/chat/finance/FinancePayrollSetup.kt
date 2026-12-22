package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate
import java.util.Locale

internal fun PageSession.setupCopy(key: String) = finance("payrollSetup.$key")

private fun setupFailure(error: Exception) = "payrollSetup." + when ((error as? PageFailure)?.code) {
    "HTTP_403" -> "denied"
    "HTTP_409" -> "conflict"
    else -> "failed"
}

internal fun JSONObject.effectiveEmployer(today: String): JSONObject {
    val versions = rows("versions")
    return versions.filter { it.text("effectiveOn") <= today }
        .maxWithOrNull(compareBy({ it.text("effectiveOn") }, { it.getInt("revision") })) ?: versions.first()
}

internal class PayrollSetupScope(
    val session: PageSession, val data: JSONObject, val ready: Boolean, val select: (String) -> Unit, val save: (JSONObject) -> Unit,
) {
    val editable = data.getBoolean("canEdit")
    val enabled = editable && ready
    val today = data.getString("today")
    val employers = data.rows("employers")
    fun label(key: String) = session.setupCopy(key)
    fun country(code: String) = Locale.Builder().setRegion(code).build().getDisplayCountry(session.copy.locale)
}

private suspend fun PageSession.payrollSetup(): JSONObject {
    val data = financeRead("payroll/setup")
    LocalDate.parse(data.getString("today"))
    data.getBoolean("canEdit")
    data.getInt("revision")
    data.getJSONObject("settings")
    for (row in data.getJSONArray("employers").rows()) {
        require(financeId(row.id) && row.rows("versions").isNotEmpty() && row.text("country").matches(Regex("[A-Z]{2}")))
        require(row.rows("departments").all { financeId(it.id) })
    }
    return data
}

@Composable
internal fun FinancePayrollSetup(session: PageSession) {
    val context = LocalContext.current
    val operation = remember { FinanceOperation(context, session.route) }
    val actions = rememberActions()
    val ready = actions.busy == null
    var saved by remember { mutableStateOf(false) }
    val area = session.uri.getQueryParameter("section") ?: "payroll"
    val employer = session.uri.getQueryParameter("employer")
    FinanceScreen(session, session.setupCopy(area), actions) {
        FinanceSettingsTabs(session, area) { session.active() && ready }
        if (!ready) NessieSpinner(label = session.finance("cash.loading"))
        if (saved) NessieNotice(session.draftText("states.saved"), tone = NessieTone.Success)
        FinanceRead(session, actions, { session.payrollSetup() }, failureKey = ::setupFailure) { data, current ->
            fun select(id: String) {
                if (current()) session.open(session.settingsAddress("employers", id))
            }
            val scope = PayrollSetupScope(session, data, ready, ::select) { command ->
                if (current() && data.getBoolean("canEdit") && actions.busy == null) {
                    saved = false
                    actions.submitRecovering("setup", { session.finance(setupFailure(it)) }) {
                        operation.submit(session, "payroll/setup", command, current) { financeId(it.id) }
                        if (!current()) return@submitRecovering
                        saved = true
                        if (command.text("action") in listOf("employer", "details")) select("")
                        actions.refresh()
                    }
                }
            }
            when {
                area == "payroll" -> key(data.getInt("revision")) { PayrollPreferences(scope) }
                employer == null -> Employers(scope)
                else -> EmployerDetail(scope, employer)
            }
        }
    }
}

@Composable
private fun EmployerDetail(scope: PayrollSetupScope, id: String) {
    val employer = scope.employers.find { it.id == id }
    if (employer != null) {
        key(employer.getInt("revision")) { EmployerForm(scope, employer) }
        PayrollDepartments(scope, employer)
    } else if (id == "new" && scope.editable) EmployerForm(scope, null)
    else NessieSection { NessieButton(scope.label("back"), { scope.select("") }) }
}

@Composable
private fun Employers(scope: PayrollSetupScope) {
    NessieSection(title = scope.label("employers")) {
        if (scope.editable) NessieButton(scope.label("addEmployer"), { scope.select("new") },
            variant = NessieButtonVariant.Primary, enabled = scope.enabled)
        for (row in scope.employers) {
            val name = row.effectiveEmployer(scope.today).obj("details").text("legalName")
            val region = scope.country(row.text("country"))
            val people = scope.label("people") + " · " + row.getInt("people")
            NessieListRow(name, subtitle = "$region · $people", accessory = NessieRowAccessory.Chevron,
                onClick = { if (scope.ready) scope.select(row.id) })
        }
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

internal fun validSetupText(text: String, limit: Int = 160, required: Boolean = true): Boolean {
    val value = text.trim()
    return (!required || value.isNotEmpty()) && value.length <= limit &&
        value.none { it.category == CharCategory.CONTROL || it.category == CharCategory.FORMAT }
}

@Composable
internal fun PayrollSetupScope.SetupField(key: String, value: String, required: Boolean = true, change: (String) -> Unit) {
    val label = label(key)
    NessieFormField(label, isRequired = required) { NessieTextField(value, change, label, enabled = enabled) }
}

@Composable
internal fun PayrollSetupScope.SetupChoice(key: String, value: String, choices: List<String>, change: (String) -> Unit) {
    val title = label(key)
    NessieFormField(title) {
        NessieSelect(title, value, change, choices.map { NessieOption(it, label(it)) }, enabled = enabled)
    }
}

@Composable
internal fun EmployerForm(scope: PayrollSetupScope, employer: JSONObject?) {
    val session = scope.session
    val version = employer?.effectiveEmployer(scope.today)
    val details = version?.obj("details")
    var step by remember { mutableIntStateOf(if (employer == null) 0 else 3) }
    var country by remember { mutableStateOf(employer?.text("country").orEmpty()) }
    var name by remember { mutableStateOf(details?.text("legalName").orEmpty()) }
    var registration by remember { mutableStateOf(details?.text("registration").orEmpty()) }
    var provider by remember { mutableStateOf(details?.text("provider").orEmpty()) }
    var frequency by remember { mutableStateOf(details?.text("frequency") ?: "monthly") }
    var payDay by remember { mutableStateOf((details?.getInt("payDay") ?: 28).toString()) }
    var month by remember { mutableStateOf(if (details?.getInt("monthOffset") == 1) "nextMonth" else "sameMonth") }
    var weekend by remember { mutableStateOf(details?.text("weekend") ?: "previous") }
    var format by remember { mutableStateOf(details?.text("bankFormat").orEmpty()) }
    var from by remember { mutableStateOf(maxOf(scope.today, version?.text("effectiveOn").orEmpty())) }
    val typed = listOf(country, name, registration, provider, frequency, payDay, month, weekend, format, from)
    val start = remember { typed }
    FinanceUnsaved(scope.editable && typed != start)
    val weekly = frequency == "weekly"
    val day = payDay.toIntOrNull()
    val validName = validSetupText(name) && validSetupText(registration, 240, false) && validSetupText(provider, required = false)
    val valid = when (step) {
        0 -> country.isNotEmpty()
        1 -> validName
        else -> validName && day != null && day in 1..(if (weekly) 7 else 31) &&
            runCatching { LocalDate.parse(from) }.isSuccess && validSetupText(format, 100, false)
    }
    fun next() {
        if (!valid || !scope.enabled) return
        if (step < 2) {
            step++
            return
        }
        val body = JSONObject().put("legalName", name).put("registration", registration).put("provider", provider)
            .put("frequency", frequency).put("payDay", day).put("weekend", weekend).put("bankFormat", format)
            .put("monthOffset", if (month == "nextMonth") 1 else 0)
        val command = JSONObject().put("details", body).put("effectiveOn", from)
        if (employer == null) command.put("action", "employer").put("country", country)
        else command.put("action", "details").put("employerId", employer.id).put("expectedRevision", employer.getInt("revision"))
        scope.save(command)
    }
    NessieSection(title = details?.text("legalName") ?: scope.label("addEmployer")) {
        if (step == 0) {
            val label = scope.label("country")
            val options = remember(session.copy.locale) {
                listOf(NessieOption("", session.cashText("choose"))) + businessCountries(session.copy.locale)
            }
            NessieFormField(label, isRequired = true) {
                NessieSelect(label, country, { country = it }, options, enabled = scope.enabled)
            }
            if (country.isNotEmpty()) NessieNotice(scope.label("providerAmounts"))
        } else if (employer != null) {
            NessieValueRow(scope.label("country"), scope.country(country))
            NessieNotice(scope.label("fixedCountry"))
        }
        if (step == 1 || employer != null) {
            scope.SetupField("legalName", name) { name = it }
            scope.SetupField("registration", registration, false) { registration = it }
            scope.SetupField("provider", provider, false) { provider = it }
        }
        if (step >= 2) {
            scope.SetupChoice("frequency", frequency, listOf("monthly", "weekly")) {
                if (frequency != it) {
                    frequency = it
                    payDay = "1"
                    month = "sameMonth"
                }
            }
            scope.SetupField(if (weekly) "weekDay" else "payDay", payDay) { payDay = it }
            if (!weekly) scope.SetupChoice("payMonth", month, listOf("sameMonth", "nextMonth")) { month = it }
            scope.SetupChoice("weekend", weekend, listOf("previous", "next", "unchanged")) { weekend = it }
            scope.SetupField("bankFormat", format, false) { format = it }
            FinanceDayInput(session, scope.label("from"), from, { from = it }, enabled = scope.enabled)
        }
        NessieButton(scope.label("back"), {
            if (step > 0 && employer == null) step-- else scope.select("")
        }, enabled = scope.ready)
        if (scope.editable) NessieButton(scope.label(if (step < 2) "continue" else "save"), ::next,
            variant = NessieButtonVariant.Primary, enabled = scope.enabled && valid)
    }
}

@Composable
internal fun PayrollDepartments(scope: PayrollSetupScope, employer: JSONObject) {
    var remove by remember { mutableStateOf("") }
    var replacement by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    FinanceUnsaved(scope.editable && (name.isNotEmpty() || code.isNotEmpty() || replacement.isNotEmpty()))
    val rows = employer.rows("departments")
    NessieSection(title = scope.label("departments")) {
        for (row in rows) {
            val people = scope.label("people") + " · " + row.getInt("people")
            NessieValueRow(row.text("name") + " · " + row.text("costCode"), people)
            if (scope.editable) NessieButton(scope.label("remove"), {
                remove = row.id
                replacement = ""
            }, enabled = scope.enabled)
        }
    }
    if (!scope.editable) return
    val current = rows.find { it.id == remove }
    if (current != null) {
        val move = current.getInt("people") > 0
        val others = rows.filter { it.id != remove }
        NessieSection(title = current.text("name")) {
            if (move) {
                val label = scope.label("moveTo")
                NessieFormField(label, isRequired = true) {
                    NessieSelect(label, replacement, { replacement = it },
                        listOf(NessieOption("", scope.session.cashText("choose"))) + others.map { NessieOption(it.id, it.text("name")) },
                        enabled = scope.enabled)
                }
            }
            NessieButton(scope.label("remove"), {
                scope.save(JSONObject().put("action", "archiveDepartment").put("departmentId", current.id)
                    .put("replacementId", if (move) replacement else JSONObject.NULL))
            }, enabled = scope.enabled && (!move || others.any { it.id == replacement }))
            NessieButton(scope.session.finance("cancel"), { remove = "" }, enabled = scope.ready)
        }
    } else NessieSection(title = scope.label("addDepartment")) {
        scope.SetupField("name", name) { name = it }
        scope.SetupField("costCode", code) { code = it }
        NessieButton(scope.label("addDepartment"), {
            scope.save(JSONObject().put("action", "department").put("employerId", employer.id).put("name", name).put("costCode", code))
        }, variant = NessieButtonVariant.Primary, enabled = scope.enabled && validSetupText(name) && validSetupText(code, 64))
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

private fun factText(value: Any?): String = when {
    value == null || value == JSONObject.NULL -> ""
    value is Number -> JSONObject.numberToString(value)
    else -> value.toString()
}

@Composable
internal fun PayrollFacts(scope: PayrollScope, person: JSONObject) {
    var date by remember { mutableStateOf(LocalDate.now().toString()) }
    val path = "$FINANCE_API/payroll/people/" + person.id + "/country-facts"
    val actions = rememberActions()
    NessieSection(title = scope.label("tax")) {
        FinanceDayInput(scope.session, scope.label("from"), date, { date = it })
    }
    if (person.rows("terms").none { !it.optBoolean("superseded") && it.text("effectiveOn") <= date }) {
        NessieNotice(scope.label("needsTerms"))
        return
    }
    key(date) {
        FinanceRead(scope.session, actions, {
            val value = scope.session.get("$path?asOf=$date")
            val fields = value.getJSONArray("fields")
            require(value.text("asOf") == date && value.text("country").length == 2 && value.text("revision").length == 64 &&
                fields.rows().map { it.getString("key") }.distinct().size == fields.length() && value.optJSONObject("values") != null)
            value
        }, failureKey = { "financePayroll.unavailable" }) { facts, current ->
            if (facts.isNull("policyVersion")) NessieNotice(scope.label("manualCountry"))
            else FactEditor(scope, path, facts, current, actions::refresh)
        }
    }
}

private fun changedFacts(fields: List<JSONObject>, changes: Map<String, Any>): JSONObject? {
    val values = JSONObject()
    for (field in fields) {
        val name = field.text("key")
        val value = changes[name] ?: continue
        if (field.text("kind") == "number" && value is String) {
            val number = value.toDoubleOrNull()?.takeIf { it.isFinite() } ?: return null
            values.put(name, number)
        } else {
            if (value is String && value.length > 500) return null
            values.put(name, value)
        }
    }
    return values
}

@Composable
private fun FactEditor(scope: PayrollScope, path: String, facts: JSONObject, valid: () -> Boolean, refresh: () -> Unit) {
    val initial = remember { facts }
    val session = scope.session
    val actions = rememberActions()
    val changes = remember { mutableStateMapOf<String, Any>() }
    var source by remember { mutableStateOf("") }
    FinanceUnsaved(changes.isNotEmpty() || source.isNotEmpty())
    val stale = listOf("revision", "policyVersion", "country").any { initial.text(it) != facts.text(it) }
    val editable = scope.book.allows("terms")
    val enabled = editable && !stale && scope.ready && actions.busy == null
    fun value(key: String) = changes[key] ?: initial.obj("values").opt(key) ?: JSONObject.NULL
    val visible = initial.rows("fields").filter { field ->
        val rule = field.optJSONObject("when")
        rule == null || value(rule.text("key")) == rule.opt("equals")
    }
    val payload = changedFacts(visible, changes)
    NessieSection(title = session.payroll("rules", "version" to initial.text("policyVersion"))) {
        for (field in visible) key(field.text("key")) {
            val name = field.text("key")
            FactControl(scope, initial, field, value(name), enabled) { changes[name] = it }
        }
        if (editable) {
            val label = scope.label("source")
            NessieFormField(label, isRequired = true) { NessieTextField(source, { source = it }, label, enabled = enabled) }
            NessieButton(scope.label("saveDetails"), {
                if (enabled && valid() && scope.current() && payload != null && payload.length() > 0) {
                    val data = JSONObject().put("effectiveFrom", initial.text("asOf")).put("country", initial.text("country"))
                        .put("policyVersion", initial.text("policyVersion")).put("source", source.trim())
                        .put("expectedRevision", initial.text("revision")).put("values", payload)
                    actions.submitRecovering("facts", { scope.label(payrollFailure(it)) }) {
                        session.page(path, data)
                        if (valid() && scope.current()) refresh()
                    }
                }
            }, variant = NessieButtonVariant.Primary,
                enabled = enabled && validSetupText(source, 250) && (payload?.length() ?: 0) > 0)
        }
        if (stale) {
            NessieNotice(scope.label("changed"))
            NessieButton(scope.label("retry"), refresh)
        } else actions.error?.let { NessieNotice(it) }
    }
}

@Composable
private fun FactControl(scope: PayrollScope, initial: JSONObject, field: JSONObject, raw: Any, enabled: Boolean, change: (Any) -> Unit) {
    val session = scope.session
    val name = field.text("key")
    val key = "payrollPolicy.fields." + initial.text("country") + "." + name
    val label = session.finance("$key.label")
    val required = field.optBoolean("required")
    val supplied = field.optJSONArray("options")
    val options = when {
        supplied != null -> List(supplied.length()) { supplied.get(it) }
        field.text("kind") == "boolean" -> listOf(true, false)
        else -> emptyList()
    }
    val update: (String) -> Unit = { if (enabled) change(if (it.isEmpty()) JSONObject.NULL else it) }
    if (options.isNotEmpty()) {
        val choices = options.mapIndexed { index, item ->
            NessieOption(index, session.finance("$key.choices.v" + factText(item).replace('.', '_')))
        }
        NessieFormField(label, isRequired = required) {
            NessieSelect(label, options.indexOf(raw), { index -> change(options.getOrNull(index) ?: JSONObject.NULL) },
                listOf(NessieOption(-1, scope.label("unknown"))) + choices, enabled = enabled)
        }
    } else if (field.text("kind") == "date") FinanceDayInput(session, label, factText(raw), update, required = false, enabled = enabled)
    else NessieFormField(label, isRequired = required) { NessieTextField(factText(raw), update, label, enabled = enabled) }
    NessieNotice(session.finance("$key.help"))
    if (required && raw == JSONObject.NULL) NessieNotice(scope.label("needsDetails"))
    initial.obj("evidence").optJSONObject(name)?.let { evidence ->
        NessieValueRow(scope.label("source"), evidence.text("source") + " · " + financeDay(evidence.text("effectiveFrom"), session.copy.locale))
    }
}

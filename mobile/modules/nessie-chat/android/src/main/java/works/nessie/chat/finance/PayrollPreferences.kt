package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

private class RegularPayrollItem(input: JSONObject? = null) {
    var name by mutableStateOf(input?.getString("name").orEmpty())
    var kind by mutableStateOf(input?.getString("kind") ?: "earning")
    fun json() = JSONObject().put("name", name).put("kind", kind)
}

@Composable
internal fun PayrollPreferences(scope: PayrollSetupScope) {
    val session = scope.session
    val original = scope.data.getJSONObject("settings")
    val second = original.getBoolean("secondApprover")
    var difference by remember { mutableStateOf(original.getInt("differencePercent").toString()) }
    var from by remember { mutableStateOf(scope.today) }
    val items = remember { original.rows("regularItems").map { RegularPayrollItem(it) }.toMutableStateList() }
    val saved = original.rows("regularItems").map { it.getString("name") to it.getString("kind") }
    FinanceUnsaved(scope.editable && (difference != original.getInt("differencePercent").toString() ||
        from != scope.today || items.map { it.name to it.kind } != saved))
    val countries = scope.employers.map { it.text("country") }.distinct().sorted()
    fun save(settings: JSONObject, effectiveOn: String) {
        if (scope.enabled) scope.save(JSONObject().put("action", "settings").put("expectedRevision", scope.data.getInt("revision"))
            .put("effectiveOn", effectiveOn).put("settings", settings))
    }
    NessieSection(title = scope.label("approval")) {
        NessieSwitchRow(scope.label("secondApprover"), second, {
            save(JSONObject(original.toString()).put("secondApprover", it), scope.today)
        }, lockedReason = when {
            !scope.editable -> scope.label("denied")
            !scope.ready -> session.finance("cash.loading")
            else -> null
        })
        scope.SetupField("difference", difference) { difference = it }
    }
    NessieSection(title = scope.label("regularItems")) {
        for (item in items) key(item) {
            scope.SetupField("name", item.name) { item.name = it }
            scope.SetupChoice("itemType", item.kind, listOf("earning", "deduction", "employerLiability")) { item.kind = it }
            if (scope.editable) NessieButton(scope.label("remove"), { items.remove(item) }, enabled = scope.enabled)
        }
        if (scope.editable) {
            NessieButton(scope.label("addItem"), { items.add(RegularPayrollItem()) }, enabled = scope.enabled && items.size < 100)
            FinanceDayInput(session, scope.label("from"), from, { from = it }, enabled = scope.enabled)
            val percent = difference.toIntOrNull()
            val valid = percent != null && percent in 0..100 && runCatching { LocalDate.parse(from) }.isSuccess &&
                items.size <= 100 && items.all { validSetupText(it.name) }
            NessieButton(scope.label("save"), {
                val settings = JSONObject().put("secondApprover", second).put("differencePercent", percent)
                    .put("regularItems", JSONArray(items.map { it.json() }))
                save(settings, from)
            }, variant = NessieButtonVariant.Primary, enabled = scope.enabled && valid)
        }
    }
    NessieSection(title = scope.label("retention")) {
        for (code in countries) NessieValueRow(scope.country(code), scope.label("askAccountant"))
    }
}

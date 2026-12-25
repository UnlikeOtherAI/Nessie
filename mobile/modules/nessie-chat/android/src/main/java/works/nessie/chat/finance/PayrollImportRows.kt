package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal data class PayrollResolution(
    val match: String = "", val name: String = "", val member: String = "", val cells: Map<String, String> = emptyMap(),
) {
    fun payload(index: Int): JSONObject {
        val row = JSONObject().put("row", index).put("cells", JSONObject(cells))
        when (match) {
            "skip" -> row.put("skip", true)
            "create" -> {
                row.put("create", true)
                if (member.isNotEmpty()) row.put("uoaSubject", member)
                if (name.isNotEmpty()) row.put("payslipName", name)
            }
            "" -> Unit
            else -> row.put("employee", match)
        }
        return row
    }
}

internal class PayrollColumns(val data: JSONObject, target: PayrollTarget) {
    val columns = data.cardStrings("columns")
    val rows = data.getJSONArray("rows")
    val mapping = data.cardStrings("mapping").toMutableStateList()
    var total by mutableStateOf(if (data.isNull("total")) "" else data.getInt("total").toString())
    val decisions = mutableStateMapOf<Int, PayrollResolution>()
    init {
        require(columns.size in 1..32 && columns.size == mapping.size && rows.length() <= 201)
        require(mapping.all { it in target.fields } && data.rows("people").all { financeId(it.id) })
    }
    fun cell(index: Int, column: Int) = rows.optJSONArray(index - 2)?.optString(column).orEmpty()
    fun choices(employer: String): JSONObject {
        val rows = decisions.keys.sorted().map { decisions.getValue(it).payload(it) }
        val value = JSONObject().put("mapping", JSONArray(mapping.toList())).put("decisions", JSONArray(rows))
            .put("total", total.toIntOrNull() ?: JSONObject.NULL)
        if (employer.isNotEmpty()) value.put("employerId", employer)
        return value
    }
}

@Composable
internal fun PayrollMap(session: PageSession, target: PayrollTarget, input: PayrollColumns, enabled: Boolean) {
    val key = if (target.hours) "hoursMapping" else if (target.people) "peopleMapping" else "runMapping"
    val options = target.fields.map { NessieOption(it, session.importLabel("f_$it")) }
    NessieNotice(session.importLabel(key, "currency" to input.data.text("currency")))
    input.columns.forEachIndexed { column, name ->
        NessieSection(title = name) {
            val sample = (0 until minOf(input.rows.length(), 3)).joinToString(" · ") { input.cell(it + 2, column) }
            NessieValueRow(session.importLabel("column"), sample)
            val title = session.importLabel("field")
            NessieFormField(title, isRequired = true) {
                NessieSelect(title, input.mapping[column], { input.mapping[column] = it }, options, enabled = enabled)
            }
            val field = input.mapping[column]
            if (field != "ignore" && field == input.data.cardStrings("mapping")[column]) NessieNotice(session.importLabel("guess"))
        }
    }
    if (!target.people && !target.hours) NessieSection {
        val title = session.importLabel("totalRow")
        val options = (0 until input.rows.length()).map { i ->
            val sample = input.rows.optJSONArray(i)?.cardStrings()?.take(2)?.joinToString(" · ").orEmpty()
            NessieOption((i + 2).toString(), (i + 2).toString() + " · " + sample)
        }
        NessieFormField(title) {
            NessieSelect(title, input.total, { input.total = it }, listOf(NessieOption("", session.importLabel("none"))) + options,
                enabled = enabled && input.data.isNull("total"))
        }
    }
}

@Composable
internal fun PayrollImportRows(scope: PayrollScope, target: PayrollTarget, input: PayrollColumns,
    preview: JSONObject, enabled: Boolean, invalidate: () -> Unit) {
    val session = scope.session
    var expanded by remember { mutableStateOf<Int?>(null) }
    for (row in preview.rows("totals")) {
        NessieNotice(session.importLabel("totalMismatch", "column" to row.text("column"),
            "actual" to row.text("actual"), "expected" to row.text("expected")))
    }
    for (row in preview.rows("rows")) key(row.getInt("row")) {
        val index = row.getInt("row")
        val number = row.text("number")
        val label = session.importLabel("row", "row" to index)
        val title = listOf(number, label).filter { it.isNotEmpty() }.joinToString(" · ")
        NessieSection(title = title) {
            NessieNotice(session.importLabel("s_" + row.text("status"), "number" to number,
                "actual" to row.text("actual"), "expected" to row.text("expected")))
            NessieButton(session.importLabel(if (expanded == index) "done" else "edit"), {
                expanded = if (expanded == index) null else index
            }, enabled = enabled)
            if (expanded == index) Editor(scope, target, input, index, enabled, invalidate)
        }
    }
}

@Composable
private fun Editor(scope: PayrollScope, target: PayrollTarget, input: PayrollColumns, index: Int, enabled: Boolean,
    invalidate: () -> Unit) {
    val session = scope.session
    val row = input.decisions[index] ?: PayrollResolution()
    fun change(next: PayrollResolution) {
        if (enabled) {
            input.decisions[index] = next
            invalidate()
        }
    }
    val options = mutableListOf(NessieOption("", session.importLabel("byNumber")), NessieOption("skip", session.importLabel("skip")))
    if (target.people) options.add(NessieOption("create", session.importLabel("newNumber")))
    options.addAll(input.data.rows("people").map { NessieOption(it.id, it.text("number")) })
    val match = session.importLabel("match")
    NessieFormField(match) {
        NessieSelect(match, row.match, { change(PayrollResolution(it, cells = row.cells)) }, options, enabled = enabled)
    }
    if (target.people && row.match == "create") {
        if ("payslipName" !in input.mapping) {
            val title = session.importLabel("f_payslipName")
            NessieFormField(title, isRequired = true) {
                NessieTextField(row.name, { change(row.copy(name = it)) }, title, enabled = enabled)
            }
        }
        PayrollMember(scope, row.member) { change(row.copy(member = it)) }
    }
    input.columns.forEachIndexed { i, title ->
        if (input.mapping[i] != "ignore") {
            val key = i.toString()
            NessieFormField(title) {
                NessieTextField(row.cells[key] ?: input.cell(index, i), { change(row.copy(cells = row.cells + (key to it))) },
                    title, enabled = enabled)
            }
        }
    }
}

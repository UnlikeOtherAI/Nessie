package works.nessie.chat

import android.util.Base64
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal fun PageSession.importLabel(key: String, vararg values: Pair<String, Any?>) = finance("payrollImport.$key", *values)

internal class PayrollTarget(val id: String, val hours: Boolean) {
    val people = id.isEmpty()
    val path = "$FINANCE_API/payroll/imports/" + if (people) "people" else if (hours) "hours-$id" else id
    val route = (if (people) PEOPLE_ROOT else "$RUNS_ROOT/$id") + "/import"
    val title = if (people) "people" else if (hours) "hours" else "amounts"
    fun receipt(key: String) = "$route?import=$key" + if (hours) "&kind=hours" else ""
    val fields = when {
        people -> listOf("number", "payslipName", "effective", "job", "country", "currency", "frequency", "base", "ignore")
        hours -> listOf("number", "date", "normalHours", "extraHours", "ignore")
        else -> listOf("number", "currency", "gross", "tax", "insurance", "employer", "net", "earned", "deducted", "ignore")
    }
}

@Composable
internal fun PayrollImportHistory(scope: PayrollScope, hours: Boolean) {
    val target = PayrollTarget(scope.run.id, hours)
    val session = scope.session
    val selected = session.uri.getQueryParameter("import")?.lowercase()
    val actions = rememberActions()
    val files = LocalFinanceFiles.current
    val request = remember { UUID.randomUUID().toString() }
    fun reason(row: JSONObject) = when {
        row.optBoolean("undone") -> session.importLabel("undone")
        !row.isNull("undoBlocked") -> session.importLabel(row.text("undoBlocked"))
        else -> null
    }
    FinanceRead(session, actions, {
        val data = session.page(target.path + "/history").getJSONArray("data")
        val rows = data.rows()
        require(rows.map { it.id }.distinct().size == data.length() && rows.all { financeId(it.id) && it.text("name").isNotEmpty() })
        rows
    }, failureKey = { "payrollImport.failure" }) { rows, current ->
        val enabled = actions.busy == null && scope.ready && !files.busy
        fun act(row: JSONObject, undo: Boolean) {
            if (!enabled || !scope.current() || !current()) return
            actions.submitRecovering("history", { actions.refresh(); session.importLabel("failure") }) {
                if (undo) {
                    check(row.optBoolean("canUndo") && !row.optBoolean("undone"))
                    val receipt = session.post(target.path + "/undo", JSONObject().put("id", row.id).put("key", request))
                    require(receipt.text("key") == request && receipt.id == row.id)
                    if (scope.current() && current()) actions.refresh()
                } else {
                    val source = session.get(target.path + "/history?id=" + row.id).getJSONObject("source")
                    val bytes = Base64.decode(source.getString("bytes"), Base64.DEFAULT)
                    require(source.text("name") == row.text("name") && bytes.size in 1..262144)
                    if (scope.current() && current()) files.saveBytes(source.text("name"), bytes)
                }
            }
        }
        NessieSection(title = session.importLabel(target.title) + " · " + session.importLabel("history")) {
            if (selected != null) {
                val row = rows.find { it.id == selected }
                if (row == null) {
                    NessieNotice(session.importLabel("failure"))
                    NessieButton(session.importLabel("reload"), actions::refresh, enabled = enabled)
                } else {
                    NessieNotice(session.importLabel("saved", "name" to row.text("name"), "count" to row.optInt("count")))
                    reason(row)?.let { NessieNotice(it) }
                    NessieButton(session.importLabel("source"), { act(row, false) }, enabled = enabled)
                    if (row.optBoolean("canUndo") && !row.optBoolean("undone")) {
                        NessieButton(session.importLabel("undo"), { act(row, true) }, enabled = enabled)
                    }
                }
            } else {
                if (rows.isEmpty()) NessieEmptyState(session.importLabel("noHistory"))
                for (row in rows) {
                    val subtitle = listOfNotNull(session.copy.date(row.text("date")), reason(row)).joinToString(" · ")
                    NessieListRow(row.text("name"), subtitle = subtitle, accessory = NessieRowAccessory.Chevron,
                        onClick = { if (enabled && current()) scope.open(target.receipt(row.id)) })
                }
            }
            actions.error?.let { NessieNotice(it) }
        }
    }
}

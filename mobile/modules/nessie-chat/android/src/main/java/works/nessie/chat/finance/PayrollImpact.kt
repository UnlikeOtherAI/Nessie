package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

internal const val RUNS_ROOT = "$STAFF_ROOT/runs"

internal fun PageSession.payPeriod(period: JSONObject) =
    financeDay(period.text("startOn"), copy.locale) + " – " + financeDay(period.text("endOn"), copy.locale)

internal fun validPayPeriod(row: JSONObject) = financeId(row.id) && row.text("status") in listOf("draft", "approved", "finalized") &&
    row.getInt("version") > 0 && listOf("startOn", "endOn").all { LocalDate.parse(row.getString(it)).toString() == row.text(it) }

@Composable
internal fun PayrollImpact(scope: PayrollScope, person: String, term: JSONObject?, date: String,
    content: @Composable (() -> Boolean) -> Unit) {
    val actions = rememberActions()
    val correction = term != null
    val prepare = date.isEmpty() && term != null && !term.optBoolean("superseded") && scope.book.allows("prepareTermCorrection")
    fun command(period: JSONObject) = JSONObject().put("action", "prepareTermCorrection").put("employeeId", person)
        .put("termId", term?.id).put("periodId", period.id).put("version", period.getInt("version"))
    FinanceRead(scope.session, actions, {
        val path = "$FINANCE_API/payroll/people/$person/terms/" + (term?.let { it.id + "/" } ?: "") + "impact"
        val data = scope.session.get(if (date.isEmpty()) path else "$path?effectiveOn=$date")
        require(data.text("employeeId") == person)
        require(if (term == null) data.text("effectiveOn") == date else data.text("termId") == term.id)
        val rows = data.getJSONArray("periods").rows()
        require(rows.map { it.id }.distinct().size == data.getJSONArray("periods").length())
        require(rows.all { validPayPeriod(it) && (it.isNull("correctionId") || financeId(it.text("correctionId"))) })
        rows
    }, failureKey = { "financePayroll.unavailable" }) { rows, valid ->
        val locked = rows.any { it.text("status") != "draft" }
        val awaiting = rows.any { it.text("status") == "approved" }
        val eligible = rows.filter { it.text("status") == "finalized" && it.isNull("correctionId") }
        if (correction || rows.isNotEmpty()) {
            NessieSection {
                if (correction) {
                    NessieNotice(scope.label(if (rows.isEmpty()) "noLockedTermsRuns" else "termsLockedRuns"))
                    if (awaiting && date.isNotEmpty()) NessieNotice(scope.label("termsAwaitFinish"))
                } else NessieNotice(scope.label(if (locked) "termsDatedLocked" else "termsDatedDrafts"))
                if (prepare && eligible.size > 1) {
                    NessieButton(scope.label("prepareAllTermCorrections"), {
                        scope.saveAll(eligible.map(::command), valid) { actions.refresh() }
                    }, enabled = scope.ready)
                }
            }
            for (row in rows) key(row.id) {
                NessieSection {
                    NessieValueRow(scope.session.payPeriod(row), scope.label(row.text("status")))
                    if (correction) scope.Link("reviewTermsRun", RUNS_ROOT + "/" + row.id)
                    if (date.isEmpty() && !row.isNull("correctionId")) {
                        scope.Link("openTermCorrection", RUNS_ROOT + "/" + row.text("correctionId"))
                    } else if (prepare && row in eligible) {
                        NessieButton(scope.label("prepareTermCorrection"), {
                            scope.save(command(row), valid) { id ->
                                actions.refresh()
                                scope.open("$RUNS_ROOT/$id")
                            }
                        }, enabled = scope.ready)
                    }
                }
            }
        }
        if (date.isNotEmpty() && !(if (correction) awaiting else locked)) content(valid)
    }
}

package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayrollTotals(scope: PayrollScope) {
    val entries = scope.run.rows("entries")
    AmountTable(scope, scope.label("totals"), entries)
    for (rows in entries.groupBy { it.text("departmentId") }.values) {
        AmountTable(scope, rows.first().text("departmentName").ifEmpty { scope.label("unassigned") }, rows)
    }
}

@Composable
private fun AmountTable(scope: PayrollScope, title: String, entries: List<JSONObject>) {
    NessieSection(title = title) {
        if (entries.isEmpty()) NessieEmptyState(scope.label("noEntries"))
        for ((group, amount) in payrollTotals(entries)) {
            val label = listOf(scope.label(group.first), group.second).filter { it.isNotEmpty() }.joinToString(" · ")
            NessieValueRow(label, scope.money(amount.toPlainString()))
        }
    }
}

@Composable
internal fun PayrollHistory(scope: PayrollScope, changes: Boolean) {
    val session = scope.session
    val run = scope.run
    val events = run.rows("participationHistory")
    val papers = run.rows("paperDownloads")
    val differences = run.rows("differences")
    if (changes && (differences.isNotEmpty() || events.isEmpty())) {
        NessieSection(title = scope.label("changes")) {
            NessieNotice(session.payroll("differenceRule", "percent" to run.optInt("differencePercent")))
            if (differences.isEmpty()) NessieEmptyState(scope.label("noDifferences"))
        }
        for (row in differences) {
            val id = row.text("employeeId")
            val person = scope.person("entries", id) ?: continue
            val prior = financeDay(row.text("previousEndOn"), session.copy.locale) + " · " + scope.money(row.text("previousNet"))
            val items = row.cardStrings("added").map { "+ $it" } + row.cardStrings("removed").map { "− $it" }
            NessieSection {
                NessieListRow(payName(person), accessory = NessieRowAccessory.Chevron, onClick = { scope.open(scope.worker(id)) })
                NessieValueRow(scope.label("previousPay"), prior)
                NessieValueRow(scope.label("net"), scope.money(person.text("net")))
                NessieValueRow(scope.label("difference"), scope.money(row.text("difference")))
                if (items.isNotEmpty()) NessieValueRow(scope.label("item"), items.joinToString(", "))
            }
        }
    }
    if (!changes) for (paper in papers) {
        NessieNotice(session.finance("cashReports.payrollDownloaded", "date" to session.copy.date(paper.text("at"))))
    }
    for (event in events.asReversed()) NessieSection(title = scope.label("participationHistory")) {
        NessieValueRow(payName(event), scope.label(if (event.optBoolean("excluded")) "excluded" else "restored"))
        val review = event.optJSONObject("reviewedPay")
        if (!event.isNull("category")) {
            val label = if (event.text("category") == "later") "payLater" else "notOwed"
            NessieNotice(scope.label(if (review == null) label else "payFullyCovered"))
        }
        NessieValueRow(scope.label("reason"), event.text("reason"))
        if (review != null) ReviewedPayslips(scope, review)
        NessieNotice(session.payroll("version", "version" to event.optInt("version")))
    }
    if (!changes) {
        PayrollPaymentHistory(scope, allowUndo = false)
        if (scope.book.allows("entry")) {
            if (scope.session.defaultFinanceBooks()) {
                PayrollImportHistory(scope, hours = false)
                PayrollImportHistory(scope, hours = true)
            }
        } else if (papers.isEmpty() && events.isEmpty()) NessieNotice(scope.label("denied"))
    }
}

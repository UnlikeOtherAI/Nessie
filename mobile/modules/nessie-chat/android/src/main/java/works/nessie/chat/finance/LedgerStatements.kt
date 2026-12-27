package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val kinds = listOf("trial_balance", "profit_and_loss", "balance_sheet", "earnings")
private const val REPORTS = "general-ledger/reports"
private val ReportAddress.mode get() = when (kind) {
    "profit_and_loss" -> "period"
    "earnings" -> "prior"
    else -> "closing"
}

private suspend fun ReportAddress.ledgerReport(): JSONObject {
    val account = params["account"]
    val data = if (account == null) {
        val response = session.get(session.booked(clientsQuery("$FINANCE_API/$REPORTS", period)))
        if (response.get("statement") == JSONObject.NULL) return JSONObject()
        response.getJSONObject("statement").apply {
            val rows = getJSONArray("accounts")
            require(getInt("version") == 1 && getString("coverage") == "posted_journals" &&
                rows.rows().size == rows.length() && rows.rows().all { financeId(it.id) })
        }
    } else {
        val query = period + mapOf("mode" to params.getValue("mode"), "page" to page.toString())
        session.financeRead(clientsQuery("$REPORTS/accounts/$account", query)).apply {
            val entries = getJSONArray("entries")
            require(getJSONObject("account").id == account && text("mode") == params["mode"] && getInt("page") == page &&
                entries.rows().size == entries.length() && entries.rows().all { financeId(it.text("journalId")) })
        }
    }
    require(data.getString("organizationId") == session.route.organization && data.getString("teamId") == session.route.team &&
        financeId(data.getString("bookId")) && ledgerSequence.matches(data.getString("throughSequence")) &&
        period.all { (key, value) -> data.getString(key) == value })
    return data
}

@Composable
internal fun LedgerStatements(report: ReportAddress) {
    val session = report.session
    FinanceRead(session, rememberActions(), { report.ledgerReport() }) { data, current ->
        val open: (String) -> Unit = { if (current()) session.open(it) }
        NessiePageMargin { NessieNotice(session.statement("coverage")) }
        if (data.length() == 0) {
            NessiePageMargin { NessieNotice(session.statement("noBook")) }
            NessieSection {
                NessieListRow(session.statement("ledger"), accessory = NessieRowAccessory.Chevron, onClick = { open(LEDGER) })
            }
        } else {
            val sequence = data.text("throughSequence")
            NessiePageMargin {
                NessieNotice(session.statement("position", "currency" to data.text("currency"), "sequence" to sequence))
            }
            val account = report.params["account"]
            if (account != null) {
                LedgerActivity(report, data, account, open)
            } else {
                val pinned = report.period + mapOf("bookId" to data.text("bookId"), "throughSequence" to sequence)
                StatementAccounts(report, data, pinned, open)
                NessieSection {
                    if ("bookId" !in report.params) {
                        NessieListRow(session.statement("pin"), accessory = NessieRowAccessory.Chevron,
                            onClick = { open(report.link(pinned + ("statement" to report.kind))) })
                    }
                    NessieListRow(session.statement("sources"), accessory = NessieRowAccessory.Chevron,
                        onClick = { open(clientsQuery("$LEDGER/sources", pinned - "bookId")) })
                }
                for (format in listOf("csv", "json")) {
                    val name = "accounting-statements-" + report.since + "--" + report.until + "-seq-$sequence.$format"
                    val label = session.statement("download", "format" to session.reportText(format))
                    FinanceDownload(session, label, name, clientsQuery("$REPORTS/exports/$format", pinned), current)
                }
            }
        }
    }
}

private fun ReportAddress.totals(data: JSONObject): List<Pair<String, String>> {
    val sheet = data.obj("balanceSheet")
    return when (kind) {
        "trial_balance" -> listOf("debit", "credit").map { it to data.obj("trialBalance").text(it) }
        "profit_and_loss" -> listOf("income", "expense", "net").map { it to data.obj("profitAndLoss").text(it) }
        "earnings" -> listOf("net" to sheet.text("priorEarnings"))
        else -> listOf("asset" to sheet.text("assets"), "liability" to sheet.text("liabilities"), "equity" to sheet.text("equity"),
            "prior_earnings" to sheet.text("priorEarnings"), "period_earnings" to sheet.text("periodEarnings"),
            "liabilities_and_equity" to sheet.text("liabilitiesAndEquity"))
    }
}

@Composable
private fun StatementAccounts(
    report: ReportAddress, data: JSONObject, pinned: Map<String, String>, open: (String) -> Unit,
) {
    val session = report.session
    fun money(key: String, row: JSONObject) = financeAmount(data, session.copy.locale, row.text(key))
    NessieTabStrip(report.kind, { open(report.link(report.period + ("statement" to it))) },
        kinds.map { NessieTab(it, session.statement(it)) })
    NessieSection(title = session.statement(report.kind)) {
        for (row in data.rows("accounts")) {
            val nominal = row.text("kind") in listOf("income", "expense")
            if (report.kind != "trial_balance" && nominal == (report.kind == "balance_sheet")) continue
            val detail = if (report.kind == "trial_balance") {
                session.statement("debit") + " " + money("closingDebit", row) + " · " +
                    session.statement("credit") + " " + money("closingCredit", row)
            } else session.statement(row.text("kind")) + " · " + money(report.mode + "Amount", row)
            NessieListRow(ledgerName(row), subtitle = detail, accessory = NessieRowAccessory.Chevron, onClick = {
                open(report.link(pinned + mapOf("statement" to report.kind, "account" to row.id, "mode" to report.mode)))
            })
        }
    }
    NessieSection(title = session.statement("total")) {
        for ((label, value) in report.totals(data)) {
            NessieValueRow(session.statement(label), financeAmount(data, session.copy.locale, value))
        }
    }
}

@Composable
private fun LedgerActivity(report: ReportAddress, data: JSONObject, account: String, open: (String) -> Unit) {
    val session = report.session
    val mode = report.params.getValue("mode")
    val label = session.statement("activityPeriod.$mode", "from" to report.since, "until" to report.until)
    NessieSection(title = ledgerName(data.obj("account"))) {
        NessieValueRow(label, financeAmount(data, session.copy.locale, data.obj("account").text(mode + "Amount")))
        NessieListRow(session.statement("back"), accessory = NessieRowAccessory.Chevron,
            onClick = { open(report.link(report.period + ("statement" to report.kind))) })
    }
    NessieSection {
        if (data.rows("entries").isEmpty()) NessieNotice(session.reportText("noActivity"))
        for (row in data.rows("entries")) {
            val detail = row.text("date") + " · " + session.statement(row.text("side")) + " " +
                financeAmount(data, session.copy.locale, row.text("amount"))
            val reversal = if (row.isNull("reversesId")) "" else " · " + session.cashText("kind.reversal")
            NessieListRow(row.text("memo") + reversal, subtitle = detail, accessory = NessieRowAccessory.Chevron,
                onClick = {
                    open(clientsQuery("$LEDGER/journals/" + row.text("journalId"), report.period - "bookId" + ("accountId" to account)))
                })
        }
    }
    fun jump(page: Int) = open(report.link(report.params + report.period + ("activityPage" to page.toString())))
    NessiePageMargin {
        NessiePager(report.page, data.optBoolean("hasNext"), { jump(report.page - 1) }, { jump(report.page + 1) })
    }
}

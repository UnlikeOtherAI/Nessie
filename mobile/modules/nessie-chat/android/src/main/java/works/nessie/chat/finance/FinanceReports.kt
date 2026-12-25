package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

internal fun PageSession.statement(key: String, vararg args: Pair<String, Any?>) = finance("ledgerStatements.$key", *args)
private val flows = listOf("receipts", "payments", "transfers")

internal class ReportAddress(val session: PageSession, through: LocalDate) {
    val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
    val accounting = params["view"] == "accounting"
    val start = if (accounting) "from" else "since"
    val since = params[start] ?: through.withDayOfMonth(1).toString()
    val until = params["until"] ?: through.toString()
    val kind = params["statement"] ?: "trial_balance"
    val page = params[if (accounting) "activityPage" else "page"]?.toIntOrNull() ?: 1
    val period = mapOf(start to since, "until" to until) +
        params.filterKeys { if (accounting) it == "bookId" || it == "throughSequence" else it == "currency" }

    fun link(fields: Map<String, String>, books: Boolean = accounting): String {
        val query = fields + params.filterKeys { it == "entityId" } + ("view" to if (books) "accounting" else "cash")
        return clientsQuery(CASH_ROOT + "reports", query.filterValues { it.isNotEmpty() })
    }
}

@Composable
internal fun FinanceReports(session: PageSession) {
    val actions = rememberActions()
    FinanceScreen(session, session.finance("menu.reports"), actions) {
        FinanceRead(session, actions, {
            val accounting = session.uri.getQueryParameter("view") == "accounting"
            val startKey = if (accounting) "from" else "since"
            val rawStart = session.uri.getQueryParameter(startKey)
            val rawUntil = session.uri.getQueryParameter("until")
            val parsedUntil = if (rawStart != null && rawUntil != null) {
                runCatching { LocalDate.parse(rawStart); LocalDate.parse(rawUntil) }.getOrNull()
            } else null
            val through = parsedUntil ?: LocalDate.parse(session.financeRead("cash/reports/overview").getString("through"))
            ReportAddress(session, through)
        }) { report, valid ->
            val open: (String) -> Unit = { if (valid()) session.open(it) }
            NessieTabStrip(if (report.accounting) "accounting" else "cash",
                { open(report.link(emptyMap(), it == "accounting")) },
                listOf(NessieTab("cash", session.statement("cash")), NessieTab("accounting", session.statement("title"))))
            ReportFilters(report, open)
            when {
                report.since > report.until -> NessiePageMargin { NessieNotice(session.reportText("invalidPeriod")) }
                report.accounting -> LedgerStatements(report)
                else -> CashReport(report)
            }
        }
    }
}

@Composable
private fun ReportFilters(report: ReportAddress, open: (String) -> Unit) {
    val session = report.session
    var since by remember { mutableStateOf(report.since) }
    var until by remember { mutableStateOf(report.until) }
    var currency by remember { mutableStateOf(report.params["currency"].orEmpty()) }
    var source by remember { mutableStateOf(report.params["sourceCurrency"].orEmpty()) }
    var flow by remember { mutableStateOf(report.params["flow"].orEmpty()) }
    var expanded by remember { mutableStateOf(since > until) }
    val detail = financeFilterDetail(
        session.filterPeriod(report.since, report.until),
        report.params["currency"]?.let { session.reportText("reportingCurrency") + " " + it },
        report.params["sourceCurrency"]?.let { session.cashText("currency") + " " + it },
        report.params["flow"]?.let { session.reportText(it) },
    )
    NessiePageMargin {
        NessieDisclosure(session.reportText("period"), expanded, { expanded = it }, detail = detail) {
            FinanceDayInput(session, session.cashText("from"), since, { since = it })
            FinanceDayInput(session, session.cashText("to"), until, { until = it })
            if (!report.accounting) {
                val choices = receiptCurrencies.map { NessieOption(it, it) }
                val all = NessieOption("", session.reportText("allEntries"))
                val label = session.reportText("reportingCurrency")
                NessieFormField(label) {
                    NessieSelect(label, currency, { currency = it },
                        listOf(NessieOption("", session.reportText("originalCurrencies"))) + choices)
                }
                NessieFormField(session.cashText("currency")) {
                    NessieSelect(session.cashText("currency"), source, { source = it }, listOf(all) + choices)
                }
                NessieFormField(session.reportText("flow")) {
                    NessieSelect(session.reportText("flow"), flow, { flow = it },
                        listOf(all) + flows.map { NessieOption(it, session.reportText(it)) })
                }
            }
            if (since > until) NessieNotice(session.reportText("invalidPeriod"))
            NessieButton(session.reportText("apply"), {
                val fields = if (report.accounting) mapOf("statement" to report.kind)
                    else mapOf("currency" to currency, "sourceCurrency" to source, "flow" to flow)
                open(report.link(fields + mapOf(report.start to since, "until" to until)))
            }, enabled = since.isNotEmpty() && since <= until, fullWidth = true)
            NessieButton(session.finance("operations.audit.clearFilters"), { open(report.link(emptyMap())) })
        }
    }
}

private suspend fun ReportAddress.cash(): JSONObject {
    val fields = period + ("page" to page.toString()) + params.filterKeys { it == "flow" || it == "sourceCurrency" }
    val data = session.financeRead(clientsQuery("cash/reports", fields))
    val selection = data.getJSONObject("period")
    val rows = data.getJSONArray("sources")
    require(data.getInt("page") == page && period.all { (k, v) -> selection.text(k) == v } &&
        selection.text("currency") == fields["currency"].orEmpty() && rows.length() <= 25 &&
        rows.rows().size == rows.length() && rows.rows().all { financeId(it.id) } &&
        data.rows("exports").all { financeId(it.id) })
    return data
}

@Composable
private fun CashReport(report: ReportAddress) {
    val session = report.session
    val actions = rememberActions()
    var saved by remember { mutableStateOf(false) }
    FinanceRead(session, actions, { report.cash() }) { data, current ->
        val open: (String) -> Unit = { if (current()) session.open(it) }
        val balances = data.rows("balances")
        NessieSection(title = session.reportText("cashBalances")) {
            if (balances.isEmpty()) NessieNotice(session.reportText("noAccounts"))
            for (row in balances) NessieValueRow(row.text("currency"), financeAmount(row, session.copy.locale))
        }
        NessiePageMargin { NessieNotice(session.reportText("cashFlowHelp")) }
        for (row in data.rows("totals")) {
            val currency = row.text("currency")
            NessieSection(title = session.reportText("cashFlow") + " · " + currency) {
                Amounts(session, row)
                NessieListRow(session.reportText("sourceEntries"), accessory = NessieRowAccessory.Chevron,
                    onClick = { open(report.link(report.period + ("sourceCurrency" to currency))) })
            }
        }
        data.optJSONObject("reporting")?.let { converted ->
            NessieSection(title = session.reportText("reportingCurrency")) {
                Amounts(session, converted)
                NessieNotice(session.reportText("rateHelp"))
                val missing = data.optInt("excludedMissingRate")
                val range = data.optInt("excludedOutOfRange")
                if (missing > 0) NessieListRow(session.finance("cashReports.missingSummary", "count" to missing),
                    accessory = NessieRowAccessory.Chevron, onClick = { open("/admin/finance?section=reporting") })
                if (range > 0) NessieNotice(session.finance("cashReports.rangeSummary", "count" to range))
            }
        }
        ReportSources(report, data, open)
        if (data.optBoolean("canExport")) {
            NessieSection(title = session.reportText("accountantExport")) {
                NessieNotice(session.reportText("exportHelp"))
                if (saved) NessieNotice(session.reportText("exportSaved"), tone = NessieTone.Success)
                CashSave(session, session.reportText("freezeExport"), JSONObject(report.period), current,
                    path = "cash/reports/exports") {
                    saved = true
                    actions.refresh()
                }
            }
            for (item in data.rows("exports")) for (format in listOf("csv", "json")) {
                val label = session.finance("cashReports.download$format", "date" to item.text("savedAt"))
                FinanceDownload(session, label, "cash-report-" + report.since + "--" + report.until + "." + format,
                    "cash/reports/exports/" + item.id + "/" + format, current)
            }
        }
        NessieSection {
            NessieListRow(session.reportText("monthEnd"), accessory = NessieRowAccessory.Chevron,
                onClick = { open("/finance/live/month-end?month=" + report.until.take(7)) })
        }
    }
}

@Composable
private fun Amounts(session: PageSession, row: JSONObject) {
    fun money(key: String) = financeAmount(row, session.copy.locale, row.text(key))
    NessieValueRow(session.reportText("receipts"), money("incoming"))
    NessieValueRow(session.reportText("payments"), money("outgoing"))
    NessieValueRow(session.cashText("net"), money("net"))
}

@Composable
private fun ReportSources(report: ReportAddress, data: JSONObject, open: (String) -> Unit) {
    val session = report.session
    NessieSection(title = session.reportText("sourceEntries")) {
        if (data.rows("sources").isEmpty()) NessieNotice(session.reportText("noActivity"))
        for (row in data.rows("sources")) {
            val parts = mutableListOf(row.text("date"), row.text("account"), session.reportText(row.text("flow")),
                financeAmount(row, session.copy.locale))
            if (!row.isNull("reversesId")) parts += session.cashText("kind.reversal")
            if (!row.isNull("exclusion")) {
                parts += session.reportText(row.text("exclusion"))
            } else if (!row.isNull("reportAmount")) {
                parts += financeAmount(data.obj("reporting"), session.copy.locale, row.text("reportAmount"))
                parts += listOf(row.obj("rate").text("rate"), row.obj("rate").text("source"))
            }
            NessieListRow(row.text("description"), subtitle = parts.filter(String::isNotEmpty).joinToString(" · "),
                accessory = NessieRowAccessory.Chevron, onClick = { open(CASH_ROOT + "transactions/" + row.id) })
        }
    }
    fun jump(page: Int) = open(report.link(report.params + report.period + ("page" to page.toString())))
    NessiePageMargin {
        NessiePager(report.page, report.page * 25 < data.optInt("total"), { jump(report.page - 1) }, { jump(report.page + 1) })
    }
}

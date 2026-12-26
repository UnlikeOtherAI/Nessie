package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*
import java.time.format.DateTimeFormatter
import java.time.YearMonth
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Locale

internal fun PageSession.reportText(key: String) = finance("cashReports." + key)

private data class MonthAccess(val month: String, val payroll: Boolean, val cash: Boolean)

private suspend fun PageSession.monthAccess(): MonthAccess = coroutineScope {
    val payrollTask = async {
        try {
            financeRead("payroll/access").optBoolean("canExportPapers")
        } catch (error: PageFailure) {
            if (error.code != "HTTP_403") throw error
            false
        }
    }
    val todayTask = async {
        try {
            Result.success(LocalDate.parse(financeRead("cash/reports/overview").getString("through")))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Result.failure(error)
        }
    }
    val payroll = payrollTask.await()
    val today = todayTask.await().fold(
        onSuccess = { it },
        onFailure = { error ->
            if (error is PageFailure && error.code == "HTTP_403" && payroll) null else throw error
        },
    )
    val month = FinanceMonth((today ?: LocalDate.now(ZoneOffset.UTC)).toString().take(7))
    MonthAccess(uri.getQueryParameter("month") ?: month.previous, payroll, today != null)
}

/** The last five years of months, newest first, and the month in the address when it is none of them. */
private fun monthChoices(selected: String, locale: Locale): List<NessieOption<String>> {
    val name = DateTimeFormatter.ofPattern("LLLL yyyy", locale)
    val now = YearMonth.now(ZoneOffset.UTC)
    val recent = (0 until 60).map { now.minusMonths(it.toLong()) }
    val chosen = runCatching { YearMonth.parse(selected) }.getOrNull()
    val months = if (chosen == null || chosen in recent) recent else recent + chosen
    return months.map { NessieOption(it.toString(), it.format(name)) }
}

@Composable
internal fun FinanceMonthEnd(session: PageSession) {
    val actions = rememberActions()
    FinanceScreen(session, session.reportText("monthEnd"), actions) {
        FinanceRead(session, actions, { session.monthAccess() }) { access, current ->
            var selected by remember { mutableStateOf(access.month) }
            NessiePageMargin {
                NessieFormField(session.reportText("packageMonth"), isRequired = true) {
                    NessieSelect(session.reportText("packageMonth"), selected, { selected = it },
                        monthChoices(selected, session.copy.locale))
                }
            }
            val period = remember(selected) { runCatching { FinanceMonth(selected) }.getOrNull() }
            if (period != null) key(selected) {
                if (access.cash) MonthReview(session, period, access.payroll, current)
                else if (access.payroll) NessiePageMargin { NessieNotice(session.reportText("payrollIncluded")) }
                if (access.payroll) FinanceDownload(session, session.reportText("payrollPapers"),
                    "payroll-$selected.zip", "payroll/months/$selected/working-papers", current)
            }
        }
    }
}

@Composable
internal fun FinanceDownload(session: PageSession, label: String, name: String, path: String, current: () -> Boolean) {
    val files = LocalFinanceFiles.current
    NessieSection {
        NessieListRow(label, subtitle = name, accessory = NessieRowAccessory.Chevron,
            onClick = { if (current() && !files.busy) files.save(session.booked("$FINANCE_API/$path"), name) })
    }
}

private fun JSONObject.checkCount(name: String, optional: Boolean = true) {
    require((optional && get(name) == JSONObject.NULL) || (get(name) is Int && getInt(name) >= 0))
}

@Composable
private fun MonthReview(session: PageSession, period: FinanceMonth, payroll: Boolean, allowed: () -> Boolean) {
    FinanceRead(session, rememberActions(), {
        session.financeRead("cash/reports/month-end/" + period.value).apply {
            require(text("month") == period.value && get("canDownload") is Boolean)
            checkCount("receipts")
            checkCount("unmatched")
        }
    }) { data, valid ->
        val current = { allowed() && valid() }
        NessieSection {
            MonthRow(session, "receiptsPending", data, "receipts", "cash/receipts", current)
            MonthRow(session, "bankUnmatched", data, "unmatched", "cash/reconciliation?tab=unmatched", current)
        }
        if (data.isNull("receipts")) NessiePageMargin { NessieNotice(session.reportText("noCashBook")) }
        if (data.getBoolean("canDownload")) {
            FinanceTicketEvidence(session, period.value, current)
            MonthPackage(session, period, payroll, current)
        } else if (payroll) NessiePageMargin { NessieNotice(session.reportText("payrollIncluded")) }
    }
    FinanceRead(session, rememberActions(), {
        try {
            session.financeRead("general-ledger/close-review?until=" + period.until).apply {
                require(text("until") == period.until)
                LocalDate.parse(getString("from"))
                checkCount("pending", false)
            }
        } catch (error: PageFailure) {
            if (error.detail?.text("code") != "FINANCE_GL_NOT_FOUND") throw error
            JSONObject()
        }
    }) { data, valid ->
        val current = { allowed() && valid() }
        val open: (String) -> Unit = { if (current()) session.open(it) }
        if (data.length() == 0) {
            NessiePageMargin { NessieNotice(session.reportText("noLedger")) }
            NessieSection { FinanceLink(session.finance("ledger.title"), "/finance/live/general-ledger", open) }
        } else NessieSection {
            val path = clientsQuery("general-ledger/sources", mapOf("from" to data.text("from"), "until" to period.until))
            MonthRow(session, "unpostedThrough", data, "pending", path, current)
            FinanceLink(session.finance("ledger.close"), "/finance/live/general-ledger/close", open)
        }
    }
    CashRecoveryLink(session, allowed)
}

@Composable
private fun MonthRow(
    session: PageSession, label: String, record: JSONObject, field: String, path: String, current: () -> Boolean,
) {
    val value = if (record.isNull(field)) session.reportText("checkUnavailable") else record.getInt(field).toString()
    NessieListRow(session.reportText(label), subtitle = value, accessory = NessieRowAccessory.Chevron,
        onClick = { if (current()) session.open("/finance/live/" + path) })
}

@Composable
private fun MonthPackage(session: PageSession, period: FinanceMonth, payroll: Boolean, current: () -> Boolean) {
    var includePay by remember(payroll) { mutableStateOf(false) }
    var model by remember { mutableStateOf("internal") }
    if (payroll) NessieSection {
        NessieSwitchRow(session.reportText("includePayroll"), includePay, { includePay = it })
    }
    val query = if (includePay && payroll) "?payroll=include" else ""
    val prefix = if (model == "internal") "accountant-internal" else model
    NessiePageMargin {
        if (period.models.size > 1) NessieFormField(session.reportText("packageCountry")) {
            NessieSelect(session.cashText("choose"), model, { model = it }, period.models.map {
                val region = it.takeLast(2).uppercase(Locale.ROOT)
                NessieOption(it, if (it == "internal") session.reportText("internalPackage")
                    else Locale.Builder().setRegion(region).build().getDisplayCountry(session.copy.locale))
            })
        } else NessieNotice(session.reportText("noCountryPackage"))
        NessieNotice(session.reportText(if (query.isEmpty()) "payrollSeparate" else "payrollIncluded"))
        NessieNotice(session.reportText("accountantCoverage"))
    }
    FinanceDownload(session, session.reportText("monthlyPackage"), prefix + "-" + period.value + "-v1.zip",
        "cash/reports/accountant-packages/" + model + "/" + period.value + query, current)
}

@Composable
internal fun CashRecoveryLink(session: PageSession, current: () -> Boolean) {
    val context = LocalContext.current
    val operations = remember { FinanceOperation(context, session.route) }
    FinanceRead(session, rememberActions(), {
        session.financeRead("cash/operations/capability").getBoolean("available") to operations.outstanding()
    }) { (available, keys), valid ->
        if (available) NessieSection {
            val open: (String) -> Unit = { if (valid() && current()) session.open(it) }
            FinanceLink(session.cashText("operationLookup"), CASH_ROOT + "operations", open)
            for (key in keys) FinanceLink(session.cashText("operationKey") + " · " + key, CASH_ROOT + "operations?key=" + key, open)
        }
    }
}

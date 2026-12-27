package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.text.DateFormat
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Currency
import java.util.Locale
import java.util.UUID
import works.nessie.ui.*

internal const val OWN_RECEIPTS = "me/receipts"
internal const val EMPLOYEE = "/finance/live/me"
internal const val EXPENSE_REVIEW = "expense-review"
private const val REVIEW = "/finance/live/cash/receipts?tab=review&"

internal fun financeId(value: String) =
    runCatching { UUID.fromString(value).toString().equals(value, true) }.getOrDefault(false)

internal fun financeDay(raw: String, locale: Locale): String {
    val date = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false }
    return runCatching { DateFormat.getDateInstance(DateFormat.MEDIUM, locale).format(date.parse(raw)!!) }
        .getOrDefault(raw)
}

internal fun financeAmount(money: JSONObject, locale: Locale, raw: String = money.text("amount")): String {
    val code = money.text("currency")
    return runCatching {
        val amount = BigDecimal(raw)
        val format = NumberFormat.getCurrencyInstance(locale)
        format.currency = Currency.getInstance(code)
        format.minimumFractionDigits = when (code) { "JPY" -> 0; "KWD" -> 3; else -> 2 }
        format.maximumFractionDigits = maxOf(format.minimumFractionDigits, amount.scale())
        format.format(amount)
    }.getOrDefault("$raw $code")
}

internal fun financeFailure(error: Exception) = when ((error as? PageFailure)?.code) {
    "HTTP_401", "HTTP_403" -> "cash.denied"
    "HTTP_404", "HTTP_409" -> "cash.conflict"
    "HTTP_400", "HTTP_413" -> "cash.invalid"
    else -> "employee.uncertain"
}

private fun receiptTone(row: JSONObject) = when (row.text("state")) {
    "accepted" -> NessieTone.Success
    "returned" -> NessieTone.Warning
    else -> NessieTone.Info
}

@Composable
internal fun FinanceReceipts(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    val staff = session.uri.path == "/finance/live/cash/receipts"
    val creating = session.uri.path == "$EMPLOYEE/receipts/new"
    val id = when {
        staff -> session.uri.getQueryParameter("submission")
        creating -> null
        else -> session.uri.pathSegments.getOrNull(4)
    }
    val page = if (id != null) 1 else session.uri.getQueryParameter("page")?.toIntOrNull() ?: 1
    val api = if (staff) EXPENSE_REVIEW else OWN_RECEIPTS
    val title = when {
        creating -> "cash.action.receipt"
        id != null -> "cash.receipt"
        staff -> "employee.queue"
        else -> "employee.title"
    }
    val includeEmployeeTabs = !staff && id == null && !creating
    // The business that holds an opened receipt, when a staff row says so.
    var holder by remember { mutableStateOf("") }
    FinanceRecordBusiness(session, holder) {
        FinanceScreen(session, session.finance(title), actions) {
            FinanceRead(session, actions, {
                require(id == null || financeId(id))
                coroutineScope {
                    val dataTask = async {
                        val data = session.financeRead("$api?page=$page" + (id?.let { "&id=$it" } ?: ""))
                        val rows = data.rows("rows")
                        require(data.opt("rows") is JSONArray && data.getJSONArray("rows").length() == rows.size &&
                            data.opt("more") is Boolean && rows.all {
                                financeId(it.id) && it.optInt("revision") > 0 && it.obj("facts").text("label").isNotEmpty() &&
                                    it.text("state") in setOf("sent", "accepted", "returned")
                            })
                        data
                    }
                    val tabsTask = async { if (includeEmployeeTabs) session.loadEmployeeTabs() else emptyList() }
                    dataTask.await() to tabsTask.await()
                }
            }) { (data, tabs), current ->
                val rows = data.rows("rows")
                if (id != null) {
                    val row = rows.firstOrNull { it.id == id }
                    if (row == null) NessieErrorState(session.finance("cash.recordMissing"))
                    else {
                        // Nothing of the receipt shows until the page is named for the business that holds it.
                        val owner = if (staff) row.text("entityId") else ""
                        SideEffect { holder = owner }
                        if (holder != owner) NessieSpinner(label = session.finance("cash.loading"))
                        else key(row.getInt("revision")) {
                            FinanceSubmission(session, actions, sessionId, row, staff, current)
                        }
                    }
                } else if (creating) {
                    FinanceReceiptForm(session, actions, sessionId, null, current) { session.open("$EMPLOYEE/receipts/$it") }
                } else {
                    FinanceReceiptList(session, rows, tabs, page, data.getBoolean("more"), staff, current)
                }
            }
        }
    }
}

private suspend fun PageSession.loadEmployeeTabs(): List<String> = coroutineScope {
    listOf("payslips", "details", "time").map { tab ->
        async {
            try {
                val result = financeRead("me/$tab")
                val visible = result.optBoolean("available") ||
                    (tab == "time" && result.optBoolean("own") && result.rows("periods").isNotEmpty())
                if (visible) tab else null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        }
    }.awaitAll().filterNotNull()
}

@Composable
private fun FinanceEmployeeTabSection(session: PageSession, tabs: List<String>, current: () -> Boolean) {
    if (tabs.isNotEmpty()) NessieSection {
        for (tab in tabs) {
            val label = when (tab) {
                "time" -> "payrollTime.title"
                "details" -> "financePayroll.details.title"
                else -> "employee.payslips"
            }
            NessieListRow(session.finance(label), accessory = NessieRowAccessory.Chevron,
                onClick = { if (current()) session.open("$EMPLOYEE?tab=$tab") })
        }
    }
}

@Composable
private fun FinanceReceiptList(
    session: PageSession, rows: List<JSONObject>, tabs: List<String>, page: Int, more: Boolean,
    staff: Boolean, current: () -> Boolean,
) {
    if (!staff) {
        FinanceEmployeeTabSection(session, tabs, current)
        NessiePageMargin {
            NessieButton(session.finance("cash.action.receipt"), {
                if (current()) session.open("$EMPLOYEE/receipts/new?draft=" + UUID.randomUUID())
            }, variant = NessieButtonVariant.Primary, fullWidth = true)
        }
    }
    if (rows.isEmpty()) {
        NessieEmptyState(session.finance("employee.empty"), message = session.finance("employee.intro").takeUnless { staff })
    } else NessieSection(title = session.finance("menu.receipts")) {
        for (row in rows) {
            val facts = row.obj("facts")
            val locale = session.copy.locale
            NessieDataRow(facts.text("label"), subtitle = financeDay(facts.text("date"), locale),
                amount = financeAmount(facts.obj("money"), locale), statusTone = receiptTone(row),
                status = session.finance("employee." + row.text("state"))) {
                if (current()) session.open((if (staff) REVIEW + "submission=" else "$EMPLOYEE/receipts/") + row.id)
            }
        }
    }
    val base = (if (staff) REVIEW else "$EMPLOYEE?") + "page="
    NessiePageMargin {
        NessiePager(page, more, { if (current()) session.open(base + (page - 1)) },
            { if (current()) session.open(base + (page + 1)) })
    }
}

@Composable
private fun ReceiptFacts(session: PageSession, facts: JSONObject) {
    val money = facts.obj("money")
    val locale = session.copy.locale
    NessieSection {
        NessieValueRow(session.finance("cash.description"), facts.text("label"))
        facts.text("merchant").takeIf { it.isNotEmpty() }?.let { NessieValueRow(session.finance("cash.merchant"), it) }
        NessieValueRow(session.finance("cash.amount"), financeAmount(money, locale))
        NessieValueRow(session.finance("cash.date"), financeDay(facts.text("date"), locale))
        facts.text("vatAmount").takeIf { it.isNotEmpty() }?.let {
            NessieValueRow(session.finance("cash.vatAmount"), financeAmount(money, locale, it))
        }
        NessieValueRow(session.finance("employee.whoPaid"),
            session.finance(if (facts.text("paidBy") == "company") "employee.company" else "employee.personal"))
    }
}

@Composable
private fun FinanceSubmission(
    session: PageSession, actions: PageActions, sessionId: String, row: JSONObject, staff: Boolean, current: () -> Boolean,
) {
    val state = row.text("state")
    NessiePageMargin {
        NessieNotice(row.text("reason"), title = session.finance("employee.$state"), tone = receiptTone(row))
    }
    ReceiptFacts(session, row.obj("facts"))
    val history = row.rows("returns")
    val missing = row.has("returns") && history.size < (row.getInt("revision") - 1) / 2
    if (history.isNotEmpty() || missing) {
        NessieSectionHeader(session.finance("employee.previousSubmissions"))
        for (entry in history) {
            NessieSectionHeader(session.finance("employee.submittedOn",
                "when" to session.copy.date(entry.text("submittedAt"))))
            ReceiptFacts(session, entry.obj("facts"))
            val date = entry.text("reviewedAt")
            NessiePageMargin {
                NessieNotice(entry.text("reason"), tone = NessieTone.Warning, title = if (date.isEmpty()) null
                    else session.finance("employee.returnedOn", "when" to session.copy.date(date)))
            }
        }
        if (missing) NessiePageMargin { NessieNotice(session.finance("employee.earlierUnavailable")) }
    }
    val api = if (staff) EXPENSE_REVIEW else OWN_RECEIPTS
    val files = LocalFinanceFiles.current
    // A staff row says whose books hold the receipt. The file and the decision go to those books.
    val holder = row.text("entityId").ifEmpty { null }
    NessieSection {
        NessieListRow(session.finance("cash.download"), subtitle = row.text("filename"),
            accessory = NessieRowAccessory.Chevron, onClick = {
                val path = financeBookPath("$FINANCE_API/$api/" + row.id + "/original", holder)
                if (current()) files.save(session.booked(path), row.text("filename"))
            })
    }
    val receipt = row.text("receiptId")
    val several = LocalFinanceBusinessNames.current.isNotEmpty()
    when {
        staff && state == "sent" -> FinanceDecision(session, actions, row, current)
        staff && state == "accepted" && financeId(receipt) -> NessiePageMargin {
            NessieButton(session.finance("cash.openReceipt"), {
                val named = if (several && holder != null) "?entityId=$holder" else ""
                if (current()) session.open("/finance/live/cash/receipts/$receipt$named")
            }, variant = NessieButtonVariant.Primary, fullWidth = true)
        }
        !staff && state == "returned" ->
            FinanceReceiptForm(session, actions, sessionId, row, current) { actions.refresh() }
    }
}

@Composable
private fun FinanceDecision(session: PageSession, actions: PageActions, row: JSONObject, current: () -> Boolean) {
    var returning by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    var uncertain by remember { mutableStateOf(false) }
    val ready = actions.busy == null && !uncertain
    fun decide(note: String?) {
        if (!current() || !ready) return
        actions.submitRecovering("review", { error ->
            val key = financeFailure(error)
            uncertain = key == "employee.uncertain"
            session.finance(key)
        }) {
            val body = JSONObject().put("revision", row.getInt("revision"))
            if (note != null) body.put("reason", note)
            val path = financeBookPath("$FINANCE_API/$EXPENSE_REVIEW/" + row.id, row.text("entityId").ifEmpty { null })
            session.post(session.booked(path), body)
            actions.refresh()
        }
    }
    NessiePageMargin {
        if (returning) {
            NessieFormField(session.finance("employee.reason"), isRequired = true) {
                NessieTextArea(reason, { reason = it.take(500) }, session.finance("employee.reason"), enabled = ready)
            }
        } else {
            NessieButton(session.finance("employee.accept"), { decide(null) }, variant = NessieButtonVariant.Primary,
                fullWidth = true, enabled = ready)
        }
        NessieButton(session.finance("employee.return"), {
            if (returning) decide(reason.trim()) else returning = true
        }, fullWidth = true, enabled = ready && (!returning || reason.isNotBlank()))
        if (returning) NessieButton(session.copy("Cancel"), { returning = false }, fullWidth = true, enabled = ready)
        if (uncertain) NessieButton(session.finance("employee.check"), actions::refresh, fullWidth = true)
    }
}

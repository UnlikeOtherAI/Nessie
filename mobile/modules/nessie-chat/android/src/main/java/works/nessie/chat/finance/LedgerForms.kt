package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

@Composable
internal fun LedgerSave(scope: LedgerScope, label: String, command: JSONObject?, valid: () -> Boolean = { true }) {
    val session = scope.session
    val actions = scope.actions
    val context = LocalContext.current
    val operation = remember { FinanceOperation(context, session.route) }
    var saved by remember { mutableStateOf(false) }
    if (saved) NessieNotice(session.cashText("saved"), tone = NessieTone.Success)
    else NessieButton(session.ledger(label), {
        if (command != null && scope.current() && valid()) {
            actions.submitRecovering("ledger", { session.ledger("errors." + ledgerError(it)) }) {
                val receipt = operation.submit(session, "general-ledger", command, { scope.current() && valid() }) {
                    financeId(it.id) && ledgerSequence.matches(it.text("sequence"))
                }
                saved = true
                if (scope.current()) when (command.text("action")) {
                    "post", "reverse" -> scope.journal(receipt.id)
                    "account" -> scope.open("")
                    else -> actions.refresh()
                }
            }
        }
    }, variant = NessieButtonVariant.Primary, fullWidth = true, enabled = actions.busy == null && command != null)
}

@Composable
internal fun LedgerSetup(scope: LedgerScope, setup: Boolean) {
    val session = scope.session
    var code by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("") }
    var date by remember { mutableStateOf(scope.today) }
    var currency by remember { mutableStateOf("") }
    FinanceUnsaved(code.isNotEmpty() || name.isNotEmpty() || kind.isNotEmpty() || currency.isNotEmpty() ||
        date.isNotEmpty() && date != scope.today)
    val types = listOf("asset", "liability", "equity", "income", "expense")
    NessiePageMargin {
        val command = if (setup) {
            NessieFormField(session.ledger("currency"), isRequired = true) {
                NessieSelect(session.ledger("choose"), currency, { currency = it }, receiptCurrencies.map { NessieOption(it, it) })
            }
            FinanceDayInput(session, session.ledger("opensOn"), date, { date = it })
            if (currency in receiptCurrencies && date.isNotEmpty())
                JSONObject().put("action", "setup").put("currency", currency).put("opensOn", date)
            else null
        } else {
            LedgerInput(session, "code", code, 24) { code = it }
            LedgerInput(session, "name", name) { name = it }
            LedgerSelect(session, "accountKind", kind, types) { kind = it }
            val value = code.trim().uppercase()
            if (value.matches(Regex("[A-Z0-9][A-Z0-9.-]{0,23}")) && name.ledgerText() != null && kind in types)
                JSONObject().put("action", "account").put("name", name.trim()).put("kind", kind).put("code", value)
            else null
        }
        LedgerSave(scope, if (setup) "createBooks" else "addAccount", command)
    }
}

@Composable
internal fun LedgerInput(
    session: PageSession, field: String, value: String, limit: Int = 240, update: (String) -> Unit,
) {
    NessieFormField(session.ledger(field), isRequired = true) {
        NessieTextField(value, update, session.ledger(field))
        if (value.length > limit) NessieNotice(session.ledger("errors.invalid"), tone = NessieTone.Warning)
    }
}

@Composable
internal fun LedgerSelect(
    session: PageSession, field: String, value: String, options: List<String>, update: (String) -> Unit,
) {
    NessieFormField(session.ledger(field), isRequired = true) {
        NessieSelect(session.ledger("choose"), value, update, options.map { NessieOption(it, session.ledger(it)) })
    }
}

@Composable
internal fun LedgerClose(scope: LedgerScope) {
    val session = scope.session
    var date by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf("") }
    FinanceUnsaved(date.isNotEmpty() || reason.isNotEmpty())
    val previous = scope.book.text("closedThrough")
    val sequence = scope.book.text("throughSequence")
    NessiePageMargin {
        NessieNotice(if (previous.isEmpty()) session.ledger("noClose") else session.ledger("currentClose", "date" to previous))
    }
    NessieSection {
        FinanceLink(session.finance("menu.reports"), CASH_ROOT + "reports") { if (scope.current()) session.open(it) }
    }
    if (!scope.data.getBoolean("canClose")) {
        LedgerDenied(scope)
        return
    }
    NessiePageMargin {
        NessieNotice(session.ledger("closeHelp"), tone = NessieTone.Warning)
        FinanceDayInput(session, session.ledger("closeThrough"), date, { date = it })
        LedgerInput(session, "reason", reason) { reason = it }
        if (date >= scope.book.text("opensOn") && date > previous && date <= scope.today) key(date, sequence) {
            val selected = date
            FinanceRead(session, rememberActions(), {
                session.financeRead("general-ledger/close-review?until=" + selected).apply {
                    require(text("until") == selected && text("hash").matches(Regex("[a-f0-9]{64}")) &&
                        get("pending") is Int && getInt("pending") >= 0)
                    LocalDate.parse(getString("from"))
                }
            }) { data, valid -> CloseReview(scope, data, reason, valid) }
        } else if (date.isNotEmpty()) NessieNotice(session.ledger("errors.closed"), tone = NessieTone.Warning)
    }
}

@Composable
private fun CloseReview(scope: LedgerScope, coverage: JSONObject, reason: String, valid: () -> Boolean) {
    val session = scope.session
    val hash = coverage.text("hash")
    val date = coverage.text("until")
    val sequence = scope.book.text("throughSequence")
    val pending = coverage.getInt("pending")
    val from = coverage.text("from")
    var checked by remember(date, sequence, hash) { mutableStateOf(false) }
    NessieNotice(session.ledger("closeCoverage", "count" to pending, "from" to from, "until" to date))
    if (pending > 0) {
        NessieButton(session.ledger("sources"), {
            if (valid()) scope.open("/sources", mapOf("from" to from, "until" to date))
        })
        NessieSwitchRow(session.ledger("acknowledgeCloseCoverage"), checked, { checked = it })
    }
    val command = if (pending == 0 || checked) reason.ledgerText()?.let {
        JSONObject().put("action", "close").put("memo", it).put("date", date)
            .put("expectedThroughSequence", sequence).put("expectedSourceCoverage", hash)
    } else null
    LedgerSave(scope, "closePeriod", command, valid)
}

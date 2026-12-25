package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

@Composable
internal fun CashMovement(session: PageSession) {
    val actions = rememberActions()
    val id = session.uri.pathSegments.last().lowercase()
    FinanceScreen(session, session.cashText("movement"), actions) {
        FinanceRead(session, actions, {
            session.cashPage("transactions", filters = mapOf("entryId" to id)).apply {
                val row = getJSONObject("selectedEntry")
                require(row.id == id && row.text("currency") in recordFinanceScales && row.text("amount").isNotEmpty())
                LocalDate.parse(row.getString("date"))
            }
        }) { page, current ->
            val row = page.obj("selectedEntry")
            val reverse = page.getBoolean("write") && row.optBoolean("canReverse")
            CashProposalList(session, "transactions", reverse, current, actions::refresh, id)
            NessieSection(title = row.text("title")) {
                NessieValueRow(session.cashText("date"), financeDay(row.text("date"), session.copy.locale))
                NessieValueRow(session.cashText("amount"), financeAmount(row, session.copy.locale))
                NessieValueRow(session.cashText("kindLabel"), session.cashText("kind." + row.text("kind").ifEmpty { "entry" }))
                NessieValueRow(session.cashText("status"), session.cashText(if (row.optBoolean("matched")) "matched" else "unmatched"))
                if (row.text("reference").isNotEmpty()) NessieValueRow(session.cashText("supplier"), row.text("reference"))
                if (row.text("transferAccount").isNotEmpty()) NessieValueRow(session.cashText("transferAccount"), row.text("transferAccount"))
            }
            CashClassification(session, id, current)
            if (reverse) CashReversal(session, row, current)
            else if (page.getBoolean("write") && listOf("receiptId", "reversesId", "reversedById").all(row::isNull)) {
                NessiePageMargin { NessieNotice(session.cashText("matchedEntry")) }
            }
            if (page.getBoolean("reconcile")) {
                if (row.optBoolean("locked")) NessiePageMargin { NessieNotice(session.cashText("closedPeriod")) }
                else if (row.text("kind") == "entry" && row.isNull("receiptId") && row.isNull("payableBill") &&
                    row.text("amount").startsWith("-")) {
                    CashReceiptMatch(session, "entry", id, current, actions::refresh)
                }
            }
            MovementLinks(session, row, current)
        }
    }
}

@Composable
private fun MovementLinks(session: PageSession, row: JSONObject, current: () -> Boolean) {
    val fields = listOf(Triple("accountId", "accounts", "account"), Triple("transferEntryId", "transactions", "openTransferLeg"),
        Triple("transferFeeId", "transactions", "openTransferFee"), Triple("transferFeeForId", "transactions", "openFeeTransfer"),
        Triple("reversesId", "transactions", "openOriginal"), Triple("reversedById", "transactions", "openReversal"),
        Triple("receiptId", "receipts", "openReceipt"), Triple("scheduleId", "schedules", "openSchedule"),
        Triple("statementLineId", "reconciliation", "openStatementLine"))
    val open: (String) -> Unit = { if (current()) session.open(it) }
    NessieSection {
        for ((field, area, name) in fields) {
            val id = row.text(field)
            if (financeId(id)) {
                val label = if (name == "account" && row.text("account").isNotEmpty()) row.text("account") else session.cashText(name)
                val suffix = if (field == "statementLineId") "?tab=matched" else ""
                FinanceLink(label, CASH_ROOT + area + "/" + id + suffix, open)
            }
        }
        cashRecord(JSONObject().put("kind", "bill").put("id", row.obj("payableBill").id)
            .put("supplierId", row.obj("payableBill").text("supplierId")))?.let {
            FinanceLink(session.finance("payables.openBill"), it, open)
        }
    }
}

@Composable
private fun CashReversal(session: PageSession, row: JSONObject, current: () -> Boolean) {
    var date by remember { mutableStateOf("") }
    var memo by remember { mutableStateOf("") }
    var reversing by remember { mutableStateOf(false) }
    FinanceUnsaved(date.isNotEmpty() || memo.isNotEmpty())
    val transfer = !row.isNull("transferEntryId") || !row.isNull("transferFeeForId")
    val title = session.cashText(if (transfer) "action.reverseTransfer" else "action.reverseEntry")
    NessiePageMargin {
        NessieDisclosure(title, reversing, { reversing = it }) {
            NessieNotice(session.cashText(if (transfer) "reverseTransferHint" else "reverseHint"),
                tone = NessieTone.Warning)
            if (!row.isNull("transferFeeId") || !row.isNull("transferFeeForId")) {
                NessieNotice(session.cashText("reverseFeeHelp"), tone = NessieTone.Warning)
            }
            FinanceDayInput(session, session.cashText("date"), date, { date = it })
            NessieFormField(session.cashText("description"), isRequired = true) {
                NessieTextField(memo, { memo = it }, session.cashText("description"))
            }
            val command = if (date.isNotEmpty()) memo.ledgerText()?.let {
                JSONObject().put("action", "reverseEntry").put("date", date).put("description", it).put("entryId", row.id)
            } else null
            CashSave(session, title, command, current) { session.open(CASH_ROOT + "transactions/" + it) }
        }
    }
}

@Composable
internal fun CashSave(
    session: PageSession, title: String, command: JSONObject?, current: () -> Boolean,
    path: String = "cash", saved: (String) -> Unit,
) {
    val context = LocalContext.current
    val operation = remember { FinanceOperation(context, session.route) }
    val actions = rememberActions()
    var done by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<String?>(null) }
    var duplicate by remember { mutableStateOf<String?>(null) }
    duplicate?.let { id ->
        NessieButton(session.cashText("receiptLines.openKept"), { if (current()) session.open(CASH_RECEIPTS + id) })
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    when {
        pending != null -> NessieButton(session.cashText("operationLookup"), {
            if (current()) session.open(CASH_ROOT + "operations?key=" + pending)
        }, fullWidth = true)
        done -> NessieNotice(session.cashText("saved"), tone = NessieTone.Success)
        else -> NessieButton(title, {
            if (command != null && current()) {
                duplicate = null
                var reserved: String? = null
                actions.submitRecovering("save", { error ->
                    val failure = cashFailure(error)
                    if (failure == "employee.uncertain") pending = reserved
                    val details = (error as? PageFailure)?.details
                    if (failure == "cash.duplicateReceipt" && details != null &&
                        details.text("organizationId") == session.route.organization && details.text("teamId") == session.route.team &&
                        financeId(details.text("receiptId"))) duplicate = details.text("receiptId")
                    session.finance(failure)
                }) {
                    val result = operation.submit(session, path, command, current, reserved = { reserved = it }) {
                        financeId(it.text("resultId"))
                    }
                    done = true
                    if (current()) saved(result.text("resultId"))
                }
            }
        }, variant = NessieButtonVariant.Primary, fullWidth = true, enabled = command != null && actions.busy == null)
    }
}

@Composable
internal fun CashReceiptMatch(
    session: PageSession, source: String, id: String, current: () -> Boolean, refresh: () -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    var page by remember { mutableIntStateOf(1) }
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    val key = if (source == "entry") "findReceipt" else "findExpense"
    fun label(row: JSONObject) = listOf("title", "account", "date", "supplier").map { row.text(it) }
        .filter { it.isNotEmpty() }.joinToString(" · ")
    NessiePageMargin {
        NessieDisclosure(session.cashText("receiptMatch." + key), expanded, { expanded = it }) {
            NessieNotice(session.cashText("receiptMatch.eligibility"))
            key(page) {
                val number = page
                FinanceRead(session, rememberActions(), {
                    session.financeRead("cash/receipt-matches/$source/$id?page=$number").apply {
                        val rows = getJSONArray("candidates")
                        require(text("source") == source && text("sourceId") == id && getInt("page") == number &&
                            rows.length() == rows.rows().size && rows.rows().all { financeId(it.id) && it.getInt("receiptRevision") > 0 })
                    }
                }) { data, valid ->
                    val rows = data.rows("candidates")
                    if (rows.isEmpty()) NessieNotice(session.cashText("receiptMatch.empty"))
                    for (row in rows) NessieButton(label(row), {
                        if (valid() && current()) selected = row
                    }, fullWidth = true)
                    if (page > 1 || data.getBoolean("hasNext")) {
                        NessiePager(page, data.getBoolean("hasNext"), { selected = null; page-- }, { selected = null; page++ })
                    }
                    selected?.let { choice ->
                        if (rows.any { it.id == choice.id && it.getInt("receiptRevision") == choice.getInt("receiptRevision") }) {
                            NessieNotice(session.cashText("receiptMatch.effect"), title = label(choice))
                            val command = JSONObject().put("action", "matchReceipt")
                                .put("receiptId", if (source == "entry") choice.id else id)
                                .put("entryId", if (source == "entry") id else choice.id)
                                .put("expectedRevision", choice.getInt("receiptRevision"))
                            key(choice) {
                                CashSave(session, session.cashText("receiptMatch.attach"), command, { valid() && current() }) { refresh() }
                            }
                        } else NessieNotice(session.cashText("conflict"), tone = NessieTone.Warning)
                        NessieButton(session.finance("cancel"), { selected = null })
                    }
                }
            }
        }
    }
}

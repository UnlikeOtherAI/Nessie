package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayableForm(
    session: PageSession, draft: PayableDraft, edit: (PayableDraft?) -> Unit, current: () -> Boolean, saved: (String) -> Unit,
) {
    val title = session.payable(draft.title)
    val start = remember(draft.action, draft.bill.id, draft.adjustment.id) { draft }
    FinanceUnsaved(draft != start)
    NessieSection(title = title) {
        if (draft.bill.id.isNotEmpty()) NessieValueRow(draft.bill.text("reference"),
            financeAmount(draft.bill.obj("due"), session.copy.locale))
        if (draft.adjustment.id.isNotEmpty()) NessieValueRow(draft.adjustment.text("reference"),
            financeAmount(draft.adjustment.obj("money"), session.copy.locale))
        if (draft.action == "payment") {
            NessieFormField(session.payable("paymentSource")) {
                NessieSelect(session.payable("paymentSource"), draft.link, { edit(draft.copy(link = it)) },
                    listOf(NessieOption(false, session.payable("newDebit")), NessieOption(true, session.payable("linkDebit"))))
            }
            NessieNotice(session.payable(if (draft.link) "linkDebitHelp" else "paymentHelp"))
        }
        if (draft.title == "detachDebit") NessieNotice(session.payable("detachDebitHelp"))
        if (draft.action == "voidBill") NessieNotice(session.payable("voidHelp"))
        val reason = if (draft.action == "voidBill") "voidReason" else "reversalReason"
        val label = if (draft.correction) session.payable(reason) else session.cashText("reference")
        NessieFormField(label, isRequired = true) {
            NessieTextField(draft.reference, { edit(draft.copy(reference = it)) }, label)
        }
        if (draft.link) PayableDebit(session, draft, edit) else PayableFields(session, draft, edit)
        CashSave(session, title, draft.command(), current, "cash/payables", saved)
        NessieButton(session.finance("cancel"), { edit(null) })
    }
}

@Composable
private fun PayableFields(session: PageSession, draft: PayableDraft, edit: (PayableDraft) -> Unit) {
    val create = draft.action == "bill"
    FinanceDayInput(session, if (create) session.payable("issuedOn") else session.cashText("date"),
        draft.date, { edit(draft.copy(date = it)) })
    if (create) {
        FinanceDayInput(session, session.payable("dueOn"), draft.due, { edit(draft.copy(due = it)) })
        NessieFormField(session.cashText("currency"), isRequired = true) {
            NessieSelect(session.cashText("choose"), draft.currency, { edit(draft.copy(currency = it)) },
                listOf(NessieOption("", session.cashText("choose"))) + receiptCurrencies.map { NessieOption(it, it) })
        }
    }
    if (!draft.correction) {
        val label = session.cashText("amount") + if (draft.code.isEmpty()) "" else " (" + draft.code + ")"
        NessieFormField(label, isRequired = true) {
            NessieTextField(draft.amount, { edit(draft.copy(amount = it)) }, label)
        }
    }
    if (create) CashRecordChoice(session, "receipt", "receipts", draft.receipt, true) { edit(draft.copy(receipt = it)) }
    if (draft.action == "payment") CashRecordChoice(session, "account", "accounts", draft.account, true,
        required = true, currency = draft.code) { edit(draft.copy(account = it)) }
}

@Composable
private fun PayableDebit(session: PageSession, draft: PayableDraft, edit: (PayableDraft) -> Unit) {
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(1) }
    fun jump(next: Int) {
        page = next
        edit(draft.copy(debit = null))
    }
    NessieFormField(session.payable("findDebit")) {
        NessieTextField(search, { search = it }, session.payable("findDebit"))
        NessieButton(session.cashText("search"), { query = search.trim(); jump(1) }, enabled = search.length <= 120)
    }
    key(page, query) {
        val actions = rememberActions()
        FinanceRead(session, actions, {
            val params = mapOf("supplierId" to draft.supplier, "billId" to draft.bill.id, "page" to page.toString(),
                "search" to query)
            val data = session.financeRead(clientsQuery("cash/payables/payment-entries", params))
            require(data.getInt("page") == page && data.text("billId") == draft.bill.id && data.has("entries"))
            data
        }) { data, valid ->
            val rows = data.rows("entries")
            val locale = session.copy.locale
            if (rows.isEmpty()) NessieNotice(session.cashText("empty"))
            for (row in rows) {
                val subtitle = listOf(row.text("accountName"), financeDay(row.text("date"), locale),
                    financeAmount(row.obj("money"), locale))
                NessieListRow(row.text("description"), subtitle = subtitle.joinToString(" · "),
                    onClick = { if (valid()) edit(draft.copy(debit = row)) })
            }
            NessiePager(page, page * 25 < data.optInt("total"), { jump(page - 1) }, { jump(page + 1) })
            draft.debit?.let { debit ->
                NessieValueRow(session.payable("recordedDebit"), debit.text("description"))
                NessieValueRow(debit.text("accountName"), financeAmount(debit.obj("money"), locale))
                NessieValueRow(session.cashText("date"), financeDay(debit.text("date"), locale))
                NessieNotice(session.payable("noCashChange"))
            }
        }
    }
}

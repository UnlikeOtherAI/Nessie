package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.receiptAction(action: String) = cashText(when (action) {
    "detachReceipt" -> "receiptMatch.detach"
    "setReceiptLines" -> "receiptLines.edit"
    else -> "action.$action"
})

private fun ReceiptDraft.receiptCommand(row: JSONObject?, supplier: JSONObject?, original: JSONObject?): JSONObject? {
    val fields = bookFacts() ?: return null
    if (get("receiptNumber").length > 120) return null
    fields.put("receiptNumber", get("receiptNumber")).put("supplierId", supplier?.id ?: JSONObject.NULL)
    if (row != null) return fields.put("action", "editReceipt").put("receiptId", row.id)
        .put("expectedRevision", row.getInt("revision"))
    if (original == null) return null
    for (key in listOf("filename", "mime", "original")) fields.put(key, original.getString(key))
    return fields.put("action", "receipt")
}

@Composable
internal fun CashReceiptForm(
    session: PageSession, row: JSONObject?, currency: String, current: () -> Boolean, refresh: () -> Unit,
) {
    val actions = rememberActions()
    val files = LocalFinanceFiles.current
    val scope = rememberCoroutineScope()
    var draft by remember {
        mutableStateOf(if (row == null) ReceiptDraft.initial(null, null).copy(values = mapOf("currency" to currency))
            else ReceiptDraft.initial(null, JSONObject().put("facts", row)).edit("receiptNumber", row.text("receiptNumber")))
    }
    var supplier by remember {
        mutableStateOf(row?.takeIf { !it.isNull("supplierId") }?.let {
            JSONObject().put("id", it.text("supplierId")).put("title", it.text("supplier"))
        })
    }
    var autoSuggest by remember { mutableStateOf(false) }
    val start = remember { draft }
    FinanceUnsaved(if (row == null) draft.source != null || supplier != null
        else draft.values != start.values || supplier?.id.orEmpty() != row.text("supplierId"))
    var finishing by remember { mutableStateOf(false) }
    val ready = actions.busy == null && !files.busy && !finishing
    LaunchedEffect(files.selection, ready) {
        val source = files.selection
        if (source != null && ready && row == null) {
            val next = draft.replace(source)
            draft = if (next["currency"].isNotEmpty()) next else next.copy(values = next.values + ("currency" to currency))
            files.selection = null
            autoSuggest = false
        }
    }
    val source = draft.source
    val original by key(source) {
        produceState<JSONObject?>(null) { value = withContext(Dispatchers.Default) { source?.wire() } }
    }
    val action = if (row == null) "receipt" else "editReceipt"
    NessieSection(title = session.receiptAction(action)) {
        if (row == null) ReceiptCapture(session, actions, "cash/receipts/scan", draft, ready, current) { draft = it }
        if (row != null || source != null) {
            ReceiptFields(session, draft, ready, personal = false) { field, value -> draft = draft.edit(field, value) }
            NessieFormField(session.cashText("receiptNumber")) {
                NessieTextField(draft["receiptNumber"], { draft = draft.edit("receiptNumber", it) },
                    session.cashText("receiptNumber"), enabled = ready)
            }
            CashRecordChoice(session, "supplier", "suppliers", supplier, ready) { supplier = it }
            if (row == null && source?.mime != "application/xml") {
                NessieNotice(session.cashText("receiptCategory.readNotice"))
                NessieSwitchRow(session.cashText("receiptCategory.suggest"), autoSuggest, { autoSuggest = it })
            }
            val command = if (ready) draft.receiptCommand(row, supplier, original) else null
            CashSave(session, session.receiptAction(action), command, current) { id ->
                if (row != null) refresh()
                else if (autoSuggest && source?.mime != "application/xml") {
                    finishing = true
                    scope.launch {
                        if (current()) runCatching { session.suggestReceipt(id, retry = false) }
                        if (session.active()) session.open(CASH_RECEIPTS + id)
                    }
                } else session.open(CASH_RECEIPTS + id)
            }
        }
    }
}

@Composable
internal fun ReceiptDecision(
    session: PageSession, access: CashReceiptAccess, action: String, current: () -> Boolean, refresh: () -> Unit,
) {
    val posting = action == "postReceipt"
    var date by remember { mutableStateOf(if (posting) access.row.text("date") else "") }
    var reason by remember { mutableStateOf("") }
    var account by remember { mutableStateOf<JSONObject?>(null) }
    FinanceUnsaved(account != null || reason.isNotEmpty() ||
        date.isNotEmpty() && (!posting || date != access.row.text("date")))
    val money = access.row.obj("money")
    val amount = financeAmount(money, session.copy.locale)
    NessieSection(title = session.receiptAction(action)) {
        NessieValueRow(access.row.text("label"), amount)
        val fields = access.command(action)
        val command = if (posting) {
            NessieNotice(session.finance("cash.postReceiptHelp", "amount" to amount))
            CashRecordChoice(session, "account", "accounts", account, true, required = true,
                currency = money.text("currency")) { account = it }
            FinanceDayInput(session, session.cashText("paidDate"), date, { date = it })
            if (date.isEmpty() || account?.text("currency") != money.text("currency")) null
            else fields.put("accountId", account?.id).put("date", date)
        } else {
            val detach = action == "detachReceipt"
            val posted = !access.row.isNull("movement")
            when {
                detach -> {
                    NessieNotice(session.cashText("receiptMatch.detachEffect"))
                    fields.put("entryId", access.move.id)
                }
                posted -> {
                    NessieNotice(session.cashText("voidPostedHelp"))
                    FinanceDayInput(session, session.cashText("date"), date, { date = it })
                    fields.put("date", date)
                }
                else -> NessieNotice(session.cashText("voidDraftHelp"))
            }
            NessieFormField(session.cashText("reason"), isRequired = true) {
                NessieTextField(reason, { reason = it }, session.cashText("reason"))
            }
            if (reason.trim().length !in 1..500 || (!detach && posted && date.isEmpty())) null
            else fields.put("reason", reason.trim())
        }
        CashSave(session, session.receiptAction(action), command, current) { refresh() }
    }
}

@Composable
internal fun ReceiptProposals(session: PageSession, access: CashReceiptAccess, current: () -> Boolean, refresh: () -> Unit) {
    val id = access.row.id
    fun posting(row: JSONObject) = row.text("operation") == "finance.cash.post_receipt"
    fun accepts(row: JSONObject): Boolean {
        val data = row.obj("review")
        if (posting(row)) return data.text("receiptId") == id && financeId(data.text("accountId")) &&
            data.obj("money").text("amount").isNotEmpty() && data.text("accountName").isNotEmpty()
        return row.text("operation") == "finance.cash.void_receipt" && data.obj("command").text("action") == "voidReceipt" &&
            data.obj("command").text("receiptId") == id
    }
    fun canApprove(row: JSONObject): Boolean {
        val data = row.obj("review")
        val revision = access.row.getInt("revision")
        return if (posting(row)) access.post && data.optInt("revision") == revision
            else access.voidable && data.obj("command").optInt("expectedRevision") == revision
    }
    FinanceProposalFeed(session, "cash/receipts/$id/proposals?include=voiding", session.finance("cashEffects.approvals"),
        session.uri.getQueryParameter("proposal"), current, refresh, ::accepts, ::canApprove,
        label = { session.receiptAction(if (posting(it)) "postReceipt" else "voidReceipt") },
        open = { session.open(CASH_RECEIPTS + id + "?proposal=" + it) }) { row, valid ->
        val data = row.obj("review")
        if (posting(row)) {
            NessiePageMargin {
                NessieNotice(session.finance("cash.postReceiptHelp",
                    "amount" to financeAmount(data.obj("money"), session.copy.locale)))
            }
            NessieSection(title = data.text("label")) {
                NessieValueRow(session.cashText("amount"), financeAmount(data.obj("money"), session.copy.locale))
                NessieValueRow(session.cashText("account"), data.text("accountName"))
                NessieValueRow(session.cashText("paidDate"), data.text("date"))
            }
        } else CashEffectReview(session, row, valid)
    }
}

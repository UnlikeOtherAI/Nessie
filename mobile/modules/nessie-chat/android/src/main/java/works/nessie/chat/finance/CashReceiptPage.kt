package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val CASH_RECEIPTS = CASH_ROOT + "receipts/"

internal class CashReceiptAccess(val row: JSONObject) {
    val move = row.obj("movement")
    private val unposted = row.text("status") == "unposted" && row.isNull("payableBill")
    val balanced = row.obj("lines").isNull("total") || row.obj("lines").text("total") == row.obj("money").text("amount")
    val edit = unposted && row.optBoolean("write")
    val post = unposted && balanced && row.optBoolean("post")
    val match = unposted && balanced && row.optBoolean("link")
    val detach = move.optBoolean("existing") && !move.optBoolean("locked") && row.optBoolean("link")
    val voidable = row.optBoolean("void") && row.isNull("payableBill") && (unposted ||
        (row.text("status") == "posted" && !move.optBoolean("existing") && !move.optBoolean("matched")))
    val actions = buildList {
        if (edit) addAll(listOf("editReceipt", "setReceiptLines"))
        if (post) add("postReceipt")
        if (voidable) add("voidReceipt")
        if (detach) add("detachReceipt")
    }

    fun command(action: String): JSONObject = JSONObject().put("action", action)
        .put("receiptId", row.id).put("expectedRevision", row.getInt("revision"))
}

private suspend fun PageSession.receiptPage(id: String?, page: Int): JSONObject {
    if (id == null) return cashPage("receipts")
    return financeRead("cash/receipts/$id?page=$page").apply {
        val filename = getString("filename")
        require(this.id == id && getInt("historyPage") == page && getInt("revision") >= 1 &&
            getJSONArray("history").length() <= 25 && get("write") is Boolean &&
            text("status") in listOf("unposted", "posted", "voided") &&
            getJSONObject("money").text("currency") in receiptCurrencies &&
            filename.isNotEmpty() && '/' !in filename && '\\' !in filename)
    }
}

@Composable
internal fun CashReceiptPage(session: PageSession) {
    val actions = rememberActions()
    val id = session.uri.lastPathSegment?.takeIf(::financeId)?.lowercase()
    val page = session.uri.getQueryParameter("page")?.toIntOrNull() ?: 1
    var action by remember { mutableStateOf("") }
    var version by remember { mutableIntStateOf(0) }
    val title = session.cashText(if (id == null) "action.receipt" else "receiptDetails")
    FinanceScreen(session, title, actions) {
        FinanceRead(session, actions, { session.receiptPage(id, page) }) { data, valid ->
            if (id == null) {
                if (data.optBoolean("write")) CashReceiptForm(session, null, data.text("preferredCurrency"), valid, actions::refresh)
                else NessiePageMargin { NessieNotice(session.cashText("denied")) }
            } else {
                val access = CashReceiptAccess(data)
                val finish = { action = ""; actions.refresh() }
                if (action.isEmpty()) {
                    ReceiptDetail(session, access, page, valid, actions::refresh) {
                        if (valid()) {
                            version = data.getInt("revision")
                            action = it
                        }
                    }
                } else {
                    when {
                        version != data.getInt("revision") || action !in access.actions ->
                            NessieErrorState(session.cashText("conflict"), onRetry = finish)
                        action == "editReceipt" -> CashReceiptForm(session, data, "", valid, finish)
                        action == "setReceiptLines" -> ReceiptLineEditor(session, access, valid, finish)
                        else -> ReceiptDecision(session, access, action, valid, finish)
                    }
                    NessiePageMargin { NessieButton(session.finance("cancel"), { action = "" }) }
                }
            }
        }
    }
}

@Composable
private fun ReceiptDetail(
    session: PageSession, access: CashReceiptAccess, page: Int, valid: () -> Boolean,
    refresh: () -> Unit, edit: (String) -> Unit,
) {
    val row = access.row
    val move = access.move
    fun open(path: String) { if (valid()) session.open(path) }
    NessieSection(title = row.text("label")) {
        NessieValueRow(session.cashText("status"), session.cashText(row.text("status")))
        ReceiptFacts(session, row)
        row.optJSONObject("payableBill")?.let { bill ->
            if (financeId(bill.id) && financeId(bill.text("supplierId"))) {
                NessieListRow(session.finance("payables.openBill"), accessory = NessieRowAccessory.Chevron, onClick = {
                    open(CASH_ROOT + "suppliers/" + bill.text("supplierId") + "?bill=" + bill.id)
                })
            }
        }
        if (financeId(move.id)) {
            val root = CASH_ROOT + "transactions/"
            NessieListRow(move.text("account"), subtitle = financeDay(move.text("date"), session.copy.locale),
                accessory = NessieRowAccessory.Chevron, onClick = { open(root + move.id) })
            move.optJSONObject("reversal")?.let { reversal ->
                NessieListRow(session.cashText("kind.reversal"),
                    subtitle = financeDay(reversal.text("date"), session.copy.locale),
                    accessory = NessieRowAccessory.Chevron, onClick = { open(root + reversal.id) })
            }
            if (move.optBoolean("existing")) {
                NessieNotice(session.cashText(if (move.optBoolean("locked")) "receiptMatch.locked" else "receiptMatch.linked"))
            }
        }
    }
    ReceiptOriginal(session, row, valid)
    if (!access.balanced) NessiePageMargin { NessieNotice(session.cashText("receiptLineTotal"), tone = NessieTone.Warning) }
    if (move.optBoolean("matched") && !move.optBoolean("existing") && row.optBoolean("void")) {
        NessiePageMargin { NessieNotice(session.cashText("matchedReceipt")) }
        NessieSection { FinanceLink(session.cashText("reconciliation"), CASH_ROOT + "reconciliation", ::open) }
    }
    ReceiptProposals(session, access, valid, refresh)
    val proposal = session.uri.getQueryParameter("proposal")
    val options = access.actions.filter { proposal == null || it == "editReceipt" }
    if (options.isNotEmpty()) NessieSection {
        for (name in options) NessieListRow(session.receiptAction(name), accessory = NessieRowAccessory.Chevron,
            onClick = { edit(name) })
    }
    if (access.match) CashReceiptMatch(session, "receipt", row.id, valid, refresh)
    key(row.optInt("revision")) { ReceiptCategory(session, row, valid, refresh) }
    ReceiptLines(session, row.obj("lines"), row.obj("money"))
    ReceiptHistory(session, row, page, ::open)
}

/** A readable original opens in the app; every original can be saved out of it. */
@Composable
private fun ReceiptOriginal(session: PageSession, row: JSONObject, valid: () -> Boolean) {
    val path = "cash/receipts/" + row.id + "/original"
    val name = row.text("filename")
    val mime = row.text("originalMime")
    val kind = if (mime.isEmpty()) null else attachmentPreviewKind(mime, name)
    var showing by remember(path) { mutableStateOf(false) }
    if (kind != null) {
        NessieSection {
            NessieListRow(session.cashText("openOriginal"), subtitle = name, accessory = NessieRowAccessory.Chevron,
                onClick = { if (valid()) showing = true })
        }
        if (showing) ScopedAttachmentPreview(session, name, session.booked("$FINANCE_API/$path"), kind, { showing = false })
    }
    FinanceDownload(session, session.cashText("download"), name, path, valid)
}

@Composable
private fun ReceiptHistory(session: PageSession, row: JSONObject, page: Int, open: (String) -> Unit) {
    for (event in row.rows("history")) {
        val kind = event.text("kind")
        NessieSection(title = session.cashText("receiptHistory.$kind")) {
            NessieValueRow(session.cashText("receiptHistory.recordedAt"), session.copy.date(event.text("recordedAt")))
            if (!event.isNull("actorId") || !event.isNull("actorName")) NessieValueRow(session.ledger("actor"),
                event.text("actorName").ifEmpty { session.finance("cashLabels.actorUnavailable") })
            if (!event.isNull("reason")) NessieValueRow(session.cashText("reason"), event.text("reason"))
            if (kind == "edited") ReceiptFacts(session, event.obj("previous"))
            if (kind == "categorised") NessieValueRow(session.cashText("category"),
                event.obj("category").text("name").ifEmpty { session.finance("cashLabels.uncategorized") })
            event.optJSONObject("movement")?.let { move ->
                val day = financeDay(move.text("date"), session.copy.locale)
                NessieListRow(move.text("title"), subtitle = day + " · " + move.text("account"),
                    accessory = NessieRowAccessory.Chevron, onClick = { open(CASH_ROOT + "transactions/" + move.id) })
            }
        }
        if (kind == "lines") ReceiptLines(session, event.obj("previous"), row.obj("money"))
    }
    fun jump(next: Int) = open(CASH_RECEIPTS + row.id + "?page=" + next)
    NessiePageMargin {
        NessiePager(page, page * 25 < row.optInt("historyTotal"), { jump(page - 1) }, { jump(page + 1) })
    }
}

@Composable
private fun ReceiptFacts(session: PageSession, row: JSONObject) {
    NessieValueRow(session.cashText("description"), row.text("label"))
    NessieValueRow(session.cashText("date"), financeDay(row.text("date"), session.copy.locale))
    NessieValueRow(session.cashText("amount"), financeAmount(row.obj("money"), session.copy.locale))
    for (field in listOf("merchant", "vatAmount", "supplier", "receiptNumber")) {
        val value = row.text(field)
        if (value.isNotEmpty()) NessieValueRow(session.cashText(field),
            if (field == "vatAmount") financeAmount(row.obj("money"), session.copy.locale, value) else value)
    }
}

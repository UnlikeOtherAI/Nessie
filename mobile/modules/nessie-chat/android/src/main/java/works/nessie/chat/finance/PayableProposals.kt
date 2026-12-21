package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayableProposals(
    address: PayableAddress, bill: JSONObject, write: Boolean, current: () -> Boolean, refresh: () -> Unit,
) {
    val session = address.session
    val fields = mapOf("supplierId" to address.supplier, "billId" to bill.id).filterValues { it.isNotEmpty() }
    fun accepts(item: JSONObject): Boolean {
        val review = item.obj("review")
        val action = review.text("action")
        val suffix = when (action) {
            "reverseCredit" -> "reverse_credit"
            "voidBill" -> "void_bill"
            "bill", "credit", "payment", "reversal" -> action
            else -> return false
        }
        return review.obj("supplier").id == address.supplier && review.obj("bill").id == bill.id &&
            (action == "bill") == bill.id.isEmpty() && item.text("operation") == "finance.payable.$suffix" &&
            review.obj("amount").text("amount").isNotEmpty() && review.obj("resultingOutstanding").text("amount").isNotEmpty()
    }
    fun approve(item: JSONObject) = write && item.obj("review").obj("bill").optInt("revision") == bill.optInt("revision")
    FinanceProposalFeed(session, clientsQuery("cash/payables/proposals", fields), session.payable("review.title"),
        address.params["proposal"], current, refresh, ::accepts, ::approve,
        label = { it.obj("review").text("reference") },
        open = { session.open(clientsQuery(address.path, address.params + ("proposal" to it))) }) { item, valid ->
        val info = item.obj("review")
        val locale = session.copy.locale
        val open: (String) -> Unit = { if (valid()) session.open(it) }
        NessieSection(title = session.payable(info.text("action"))) {
            NessieValueRow(session.cashText("supplier"), info.obj("supplier").text("name"))
            NessieValueRow(session.cashText("reference"), info.text("reference"))
            NessieValueRow(session.cashText("date"), financeDay(info.text("date"), locale))
            NessieValueRow(session.payable("dueOn"), financeDay(info.text("dueOn"), locale))
            NessieValueRow(session.cashText("amount"), financeAmount(info.obj("amount"), locale))
            NessieValueRow(session.payable("outstanding"), financeAmount(info.obj("currentOutstanding"), locale))
            NessieValueRow(session.payable("review.resultingOutstanding"), financeAmount(info.obj("resultingOutstanding"), locale))
            info.optJSONObject("sourceReceipt")?.let {
                FinanceLink(it.text("label"), CASH_ROOT + "receipts/" + it.id, open)
            }
            info.optJSONObject("originalAdjustment")?.let {
                NessieValueRow(session.payable("review.originalAdjustment"), it.text("reference"))
            }
            info.optJSONObject("account")?.let { NessieValueRow(session.cashText("account"), it.text("name")) }
            info.optJSONObject("existingDebit")?.let {
                NessieValueRow(session.payable("recordedDebit"), it.text("description"))
                NessieValueRow(it.text("accountName"), financeAmount(it.obj("money"), locale))
            }
            if (!info.isNull("cashEffect")) NessieValueRow(session.payable("review.cashEffect"),
                financeAmount(info.obj("cashEffect"), locale))
            else NessieNotice(session.payable("noCashChange"))
            val id = item.obj("receipt").text("billId")
            if (item.text("status") == "completed" && financeId(id)) {
                FinanceLink(session.payable("openBill"), SUPPLIER_ROOT + address.supplier + "?bill=" + id, open)
            }
        }
    }
}

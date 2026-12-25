package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

@Composable
internal fun PaymentProposals(book: SettlementBook, route: SettlementAddress, current: () -> Boolean, refresh: () -> Unit) {
    val session = book.session
    @Composable fun feed(key: String, group: String, title: String) {
        val target = session.uri.getQueryParameter(key)?.lowercase()
        if (route.client != null && target == null) return
        val path = clientsQuery("native/$group/proposals", mapOf("ledgerId" to book.ledger))
        fun operation(row: JSONObject) = row.text("operation").removePrefix("finance.native.")
        FinanceProposalFeed(session, path, title, target, current, refresh,
            { acceptsPayment(book, route, it, key == "proposal") }, { book.allows(operation(it)) },
            { session.payment("actions." + operation(it)) }, { id ->
                val address = clientsQuery("/finance/live/settlements", mapOf(key to id))
                if (current()) session.open(book.books.entities.path(address))
            }, refusal = { status ->
                session.payment(if (key != "proposal" && status == 409) "states.conflict" else "states.unavailable")
            }) { row, valid ->
            val action = PaymentOperation.entries.first { it.action == operation(row) }
            PaymentProposal(book, row.obj("review"), action, valid)
        }
    }
    feed("proposal", "settlements", session.payment("actions.settlement.record"))
    feed("applicationProposal", "allocations", session.payment("reviewTitle"))
}

private fun acceptsPayment(book: SettlementBook, route: SettlementAddress, row: JSONObject, record: Boolean): Boolean {
    val review = row.obj("review")
    val receipt = row.optJSONObject("receipt")
    val action = PaymentOperation.entries.firstOrNull { row.text("operation") == "finance.native." + it.action } ?: return false
    val result = review.text(if (record) "settlementId" else "resultId")
    val code = review.obj("money").text("currency")
    val debtor = book.session.clientFilter(review.obj("debtor").toString())
    if ((action == PaymentOperation.Record) != record || !financeId(row.text("key")) || !financeId(result) ||
        review.text("ledgerId") != book.ledger || (route.client != null && route.client.reference != debtor.reference) ||
        financeAmount(review.obj("money"), code).signum() <= 0 ||
        runCatching { LocalDate.parse(review.text(if (record) "receivedDate" else "date")) }.isFailure ||
        (row.text("status") == "completed") != (receipt != null) ||
        (receipt != null && (receipt.text("key") != row.text("key") || receipt.text("ledgerId") != book.ledger ||
            receipt.text("action") != action.action || receipt.text("resultId") != result))) return false
    if (!record) return validApplication(review, action, code)
    val issuer = review.obj("issuer")
    val payer = review.obj("payer").optJSONObject("reference")
    val checked = review.obj("reviewed")
    if (payer != null) book.session.clientFilter(payer.toString())
    return issuer.text("teamId") == book.session.route.team && issuer.text("organizationId") == book.session.route.organization &&
        financeId(issuer.text("issuerId")) && review.text("issuerConfigurationHash").length == 64 &&
        review.obj("payer").text("description").isNotBlank() && review.obj("evidence").text("reference").isNotBlank() &&
        checked.draftAt("debtor.reference").financeSame(review.obj("debtor")) &&
        (if (payer == null) checked.isNull("payer") else payer.financeSame(checked.draftAt("payer.reference"))) &&
        checked.obj("attachment").text("attachmentId") == review.obj("evidence").text("attachmentId")
}

private fun validApplication(review: JSONObject, action: PaymentOperation, code: String): Boolean {
    val capacity = review.obj("capacity")
    val source = capacity.obj("source")
    val kind = source.text("kind")
    if (review.text("action") != action.action || kind !in listOf("settlement", "credit") ||
        !financeId(source.text(kind + "Id")) || review.text("sourceLabel").isBlank()) return false
    financeAmount(capacity.obj("available"), code)
    if (action == PaymentOperation.Refund) return review.obj("evidence").text("reference").isNotBlank()
    val invoice = review.obj("invoice")
    val balance = invoice.obj("balance")
    if (invoice.text("number").isBlank() || !financeId(balance.text("invoiceId")) ||
        balance.text("throughSequence") != capacity.text("throughSequence")) return false
    financeAmount(balance.obj("outstanding"), code)
    if (action == PaymentOperation.Reverse) return financeId(review.text("allocationId")) && review.text("reason").isNotBlank()
    if (!review.isNull("disputedAmount")) financeAmount(review.obj("disputedAmount"), code)
    return review.has("disputedAmount")
}

@Composable
private fun PaymentProposal(book: SettlementBook, row: JSONObject, action: PaymentOperation, valid: () -> Boolean) {
    val session = book.session
    val balance = row.draftAt("invoice.balance")
    val command = row.draftSet("effectiveDate", row.text("date")).draftSet("invoiceId", balance.text("invoiceId"))
    val words = JSONObject().put("allocated", row.obj("money")).put("invoice", row.obj("invoice").text("number"))
        .put("invoiceId", balance.text("invoiceId"))
    NessieSection(title = session.payment("actions." + action.action)) {
        PaymentFacts(book, action, command, words, valid)
        if (action != PaymentOperation.Record) {
            val source = row.draftAt("capacity.source")
            val credit = source.text("kind") == "credit"
            val root = if (credit) "/finance/live/credits" else "/finance/live/settlements"
            val id = source.text(if (credit) "creditId" else "settlementId")
            NessieListRow(session.payment(if (credit) "creditSource" else "receiptTitle"), subtitle = row.text("sourceLabel"),
                accessory = NessieRowAccessory.Chevron, onClick = {
                    if (valid()) session.open(book.books.entities.path("$root/$id"))
                })
            NessieValueRow(session.payment("capacity.available"), financeAmount(row.draftAt("capacity.available"), session.copy.locale))
            if (action != PaymentOperation.Refund) {
                NessieValueRow(session.payment("due"), financeAmount(balance.obj("outstanding"), session.copy.locale))
            }
        }
    }
}

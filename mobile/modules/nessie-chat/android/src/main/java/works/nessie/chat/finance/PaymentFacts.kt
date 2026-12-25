package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PaymentFacts(book: SettlementBook, action: PaymentOperation, command: JSONObject, words: JSONObject, current: () -> Boolean) {
    val session = book.session
    val locale = session.copy.locale
    val date = listOf("receivedDate", "effectiveDate", "refundedDate").map { command.text(it) }.firstOrNull { it.isNotEmpty() }
    val amount = if (action == PaymentOperation.Reverse) words.obj("allocated") else command.obj("money")
    NessieNotice(session.payment(action.meaning))
    NessieValueRow(session.payment("fields.amount"), financeAmount(amount, locale))
    NessieValueRow(session.payment("fields.date"), financeDay(date.orEmpty(), locale))
    PaymentParty(book, "debtor", words, command.optJSONObject("debtor") ?: words.draftAt("debtor.reference"), current,
        command.draftAt("reviewed.debtor").text("recordVersion"))
    if (action == PaymentOperation.Record) {
        NessieValueRow(session.payment("fields.payerDescription"), command.obj("payer").text("description"))
        val payer = command.obj("payer").optJSONObject("reference")
        if (payer == null) NessieNotice(session.payment("unlinkedPayer")) else PaymentParty(book, "payer", words, payer, current)
    }
    if (words.text("source").isNotEmpty()) NessieValueRow(session.payment("destination"), words.text("source"))
    if (action == PaymentOperation.Record || action == PaymentOperation.Refund) {
        NessieValueRow(session.payment("fields.evidence"), command.obj("evidence").text("reference"))
    }
    if (action == PaymentOperation.Allocate) {
        val disputed = command.optJSONObject("disputedAmount")
        val text = if (disputed == null) session.payment("notKnown") else financeAmount(disputed, locale)
        NessieValueRow(session.payment("fields.disputedAmount"), text)
    }
    if (action == PaymentOperation.Reverse) {
        NessieValueRow(session.payment("fields.reason"), command.text("reason"))
        if (words.text("invoice").isNotEmpty()) {
            val parts = listOf(words.text("invoice"), financeAmount(words.obj("allocated"), locale),
                financeDay(words.text("allocationDate"), locale))
            NessieValueRow(session.payment("destination"), parts.filter { it.isNotEmpty() }.joinToString(" · "))
        }
    }
    val id = if (action == PaymentOperation.Allocate) command.text("invoiceId") else words.text("invoiceId")
    if (financeId(id)) {
        if (words.text("invoice").isNotEmpty()) NessieValueRow(session.payment("invoice"), words.text("invoice"))
        if (book.books.allows("invoice")) NessieButton(session.payment("viewInvoice"), {
            if (current()) session.open(book.books.entities.path("/finance/live/invoices/" + id))
        })
    }
}

@Composable
private fun PaymentParty(
    book: SettlementBook, name: String, words: JSONObject, reference: JSONObject, current: () -> Boolean,
    version: String = "",
) {
    val link = runCatching { book.session.clientFilter(reference.toString()) }.getOrNull() ?: return
    val label = financeClientName(book.session, reference, words.obj(name).text("label"), version)
    NessieListRow(book.session.payment("fields.$name"), subtitle = label, accessory = NessieRowAccessory.Chevron, onClick = {
        if (current()) book.session.open(book.books.entities.path(link.financePath))
    })
}

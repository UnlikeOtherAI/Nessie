package works.nessie.chat

import org.json.JSONObject
import java.time.LocalDate
import java.util.UUID

internal class PaymentOrder(
    val book: SettlementBook, val action: PaymentOperation, val source: PaymentSource? = null,
    val data: JSONObject = JSONObject(), val invoice: JSONObject = JSONObject(), val balance: JSONObject = JSONObject(),
    val allocation: JSONObject = JSONObject(),
) {
    val key = listOf("form", book.ledger, action.action, source?.kind.orEmpty(), source?.id.orEmpty(), invoice.id, allocation.id)
        .joinToString("/")
    val sequence = data.draftAt("coverage.point").text("throughSequence")
    val currency = data.draftAt("capacity.available").text("currency")

    private fun required(value: String) = value.trim().also { require(it.length in 1..500) }

    private fun money(raw: String, code: String, allowZero: Boolean = false): JSONObject {
        val value = requireNotNull(financeDecimal(raw, requireNotNull(recordFinanceScales[code])))
        require(allowZero || value.toBigDecimal().signum() > 0)
        return JSONObject().put("currency", code).put("amount", value)
    }

    private fun evidence(input: JSONObject) =
        FinanceCommitment.observation(book.session.route.team, required(input.text("statement")))

    private fun base() = JSONObject().put("contractVersion", 1).put("ledgerId", book.ledger)
        .put("key", UUID.randomUUID().toString()).put(action.result, UUID.randomUUID().toString())

    private suspend fun receipt(input: JSONObject): JSONObject {
        val debtor = input.draftAt("debtor.reference")
        val payer = input.obj("payer").optJSONObject("reference")
        book.session.clientFilter(debtor.toString())
        if (payer != null) book.session.clientFilter(payer.toString())
        val command = base().put("issuer", requireNotNull(book.issuer)).put("debtor", debtor).put("receivedDate", input.text("date"))
            .put("payer", JSONObject().put("description", required(input.text("payerDescription"))).put("reference", payer ?: JSONObject.NULL))
            .put("money", money(input.text("amount"), input.text("currency"))).put("evidence", evidence(input))
        val reviewed = book.session.post("$FINANCE_API/native/settlements/review", command)
        val matched = if (payer == null) reviewed.has("payer") && reviewed.isNull("payer")
            else payer.financeSame(reviewed.draftAt("payer.reference"))
        if (!matched || !debtor.financeSame(reviewed.draftAt("debtor.reference")) || !reviewed.has("attachment") ||
            !reviewed.isNull("attachment")) throw DraftStateError("reviewUnavailable")
        return command.put("reviewed", reviewed)
    }

    private fun application(input: JSONObject, source: PaymentSource): JSONObject {
        val date = input.text("date")
        val command = base().put("expectedThroughSequence", sequence)
        if (action == PaymentOperation.Reverse) {
            require(allocation.obj("source").financeSame(source.reference) && allocation.id.isNotEmpty())
            return command.put("allocationId", allocation.id).put("effectiveDate", date).put("reason", required(input.text("reason")))
        }
        val amount = money(input.text("amount"), currency)
        val value = financeAmount(amount, currency)
        require(value <= financeAmount(data.draftAt("capacity.available"), currency))
        command.put("source", source.reference).put("money", amount)
        if (action == PaymentOperation.Refund) return command.put("refundedDate", date).put("evidence", evidence(input))
        val raw = input.text("disputedAmount")
        val disputed = if (raw.isEmpty()) null else money(raw, currency, true)
        require(invoice.id == balance.text("invoiceId") && balance.text("throughSequence") == sequence &&
            value <= financeAmount(balance.obj("outstanding"), currency) && (disputed == null || financeAmount(disputed, currency) <= value))
        return command.put("invoiceId", invoice.id).put("effectiveDate", date).put("disputedAmount", disputed ?: JSONObject.NULL)
    }

    /** An approver reads which invoice a reversal reopens by its number. */
    private suspend fun reversedInvoice(): String {
        val id = allocation.text("invoiceId")
        require(financeId(id))
        val point = data.draftAt("coverage.point")
        val path = clientsQuery("$FINANCE_API/native/invoices/$id/balance", *financeSnapshot(point).toTypedArray())
        val document = book.session.get(path).obj("document").obj("value")
        if (document.id != id || document.text("number").isEmpty()) throw DraftStateError("source")
        return document.text("number")
    }

    suspend fun review(input: JSONObject): PaymentIntent {
        require(book.allows(action.action) && LocalDate.parse(input.text("date")).toString() == input.text("date"))
        if (action == PaymentOperation.Record) return PaymentIntent(action, receipt(input), input)
        val source = requireNotNull(source)
        val command = application(input, source)
        val record = data.draftAt("record.value")
        val label = if (source.credit == null) record.obj("evidence").text("reference") else record.text("number")
        val words = input.draftSet("source", label).draftSet("debtor.reference", record.obj("economicDebtor"))
            .draftSet("invoice", invoice.text("number")).draftSet("invoiceId", allocation.text("invoiceId"))
            .draftSet("allocated", allocation.optJSONObject("money"))
        if (action == PaymentOperation.Reverse) {
            val named = words.draftSet("invoice", reversedInvoice())
                .draftSet("allocationDate", allocation.text("effectiveDate"))
            return PaymentIntent(action, command, named)
        }
        return PaymentIntent(action, command, words)
    }
}

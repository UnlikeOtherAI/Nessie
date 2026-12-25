package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

internal const val SAMPLE_PAYMENT = "0176c922-be4a-49a0-be4b-849c3ee51293"

internal class ExamplePayments(invoice: JSONObject, private val credit: JSONObject) {
    init {
        val vector = FinanceCommitment.observation("902e1ab8-8846-407e-88b6-548dfc982a82", " Cafe\u0301/Rail 551 ")
        check(vector.text("reference") == "Café/Rail 551" && vector.text("sourceKey") == "a456101a-0b07-8ec3-983c-e50390463756")
    }

    private val received = "9c304252-bfe8-4f0e-86a6-099633cc1e51"
    private val client = invoice.obj("economicDebtor")
    private val payment = JSONObject().put("id", SAMPLE_PAYMENT).put("authority", invoice.obj("authority"))
        .put("economicDebtor", client).put("operationId", received).put("money", money("15.00"))
        .put("receivedDate", "2026-12-02").put("payer", JSONObject().put("reference", JSONObject.NULL).put("description", "Cedar Studio"))
        .put("evidence", JSONObject().put("kind", "manual").put("reference", "Rail 551").put("sourceKey", received)
            .put("attachmentId", JSONObject.NULL))

    private fun money(amount: String) = JSONObject().put("amount", amount).put("currency", "GBP")

    private fun record(value: JSONObject, action: String, sequence: String, day: String): JSONObject {
        val event = JSONObject().put("kind", action).put("ledgerId", SAMPLE_FINANCE_LEDGER).put("sequence", sequence)
            .put("operationId", value.text("operationId")).put("entityId", value.id)
            .put("knownAt", day + "T14:00:00.000Z").put("effectiveAt", day + "T00:00:00.000Z")
        return JSONObject().put("value", value).put("event", event)
    }

    private val receivedRows = mutableListOf(record(payment, "settlement.record", "1", "2026-12-02"))
    private val applications = mutableListOf<JSONObject>()
    private val refunds = mutableListOf<JSONObject>()
    private var number = 5
    val sequence get() = number.toString()

    init {
        fun seed(cash: Boolean, id: String, amount: String, sequence: String) {
            val source = if (cash) JSONObject().put("kind", "settlement").put("settlementId", payment.id)
                else JSONObject().put("kind", "credit").put("creditId", credit.id)
            val allocation = JSONObject().put("id", id).put("ledgerId", SAMPLE_FINANCE_LEDGER).put("money", money(amount))
                .put("effectiveDate", "2026-12-03").put("source", source).put("operationId", id).put("invoiceId", SAMPLE_PREPARATION)
                .put("disputedAmount", JSONObject.NULL)
            applications += record(allocation, "allocation.create", sequence, "2026-12-03").put("reversal", JSONObject.NULL)
        }
        seed(true, "06a96020-c5e5-4da8-8010-eaf5df2cda7a", "10.00", "4")
        seed(false, "d5b508a2-bbd6-4c9d-bc58-afe5835b8717", "4.00", "5")
    }

    fun receipts(path: String, request: JSONObject, point: JSONObject): JSONObject {
        val coverage = JSONObject().put("point", point).put("basis", "native_recorded_only").put("externalBooks", "not_assessed")
            .put("settlements", "complete")
        val data = JSONObject().put("snapshot", point).put("coverage", coverage)
            .put("evidenceMeaning", "recorded_observation").put("bankExecution", "not_performed")
        if (path != "settlements/query") {
            val row = receivedRows.single { it.obj("value").id == path.substringAfterLast('/') }
            return data.put("settlement", row)
        }
        val filter = request.optJSONObject("filter")
        if (filter != null) check(filter.text("basis") == "economic_debtor")
        val rows = receivedRows.filter { filter == null || filter.obj("client").financeSame(it.draftAt("value.economicDebtor")) }
        return data.put("settlements", JSONArray(rows.reversed())).put("sourceIdentity", "7".repeat(64))
            .put("filter", filter ?: JSONObject.NULL).put("pageCoverage", "exhausted").put("nextCursor", JSONObject.NULL)
    }

    private fun total(rows: List<JSONObject>) = rows.filter { it.isNull("reversal") }
        .sumOf { it.draftAt("value.money").text("amount").toBigDecimal() }

    fun balance(result: JSONObject): JSONObject {
        val (payments, credits) = applications.partition { it.draftAt("value.source").text("kind") == "settlement" }
        val due = "23.40".toBigDecimal() - total(payments) - total(credits)
        return result.put("allocations", JSONArray(applications)).put("balance", JSONObject().put("invoiceId", SAMPLE_PREPARATION)
            .put("basis", "complete_native_ledger").put("throughSequence", sequence).put("gross", money("23.40"))
            .put("activePayments", money(total(payments).toPlainString())).put("activeCredits", money(total(credits).toPlainString()))
            .put("outstanding", money(due.toPlainString())))
    }

    fun capacity(request: JSONObject, coverage: JSONObject): JSONObject {
        val source = request.getJSONObject("source")
        val cash = source.text("kind") == "settlement"
        val row = if (cash) receivedRows.single { it.obj("value").id == source.text("settlementId") }
            else record(credit, "credit.issue", "3", "2026-12-01")
        val value = row.obj("value")
        check(source.text(if (cash) "settlementId" else "creditId") == value.id)
        val point = coverage.obj("point")
        val bounds = request.obj("snapshot")
        for (key in listOf("knownThrough", "effectiveThrough")) if (bounds.has(key)) point.put(key, bounds.text(key))
        val original = if (cash) value.obj("money") else money("6.00")
        val code = original.text("currency")
        val anchor = JSONObject().put("authority", value.obj("authority")).put("currency", code)
            .put("economicDebtor", value.obj("economicDebtor")).put("basis", "immutable_economic_anchors")
        fun visible(item: JSONObject) = source.financeSame(item.draftAt("value.source")) && financeRecorded(item.obj("event"), point)
        val allocations = applications.filter(::visible).map {
            if (financeRecorded(it.draftAt("reversal.event"), point)) it else it.draftSet("reversal", JSONObject.NULL)
        }
        val returned = refunds.filter(::visible)
        val remaining = original.text("amount").toBigDecimal() - total(allocations) - total(returned)
        fun amount(value: java.math.BigDecimal) = money(value.toPlainString()).put("currency", code)
        val balance = JSONObject().put("source", source).put("throughSequence", point.text("throughSequence"))
            .put("original", original).put("activeAllocated", amount(total(allocations)))
            .put("recordedRefunds", amount(total(returned))).put("available", amount(remaining))
        return JSONObject().put("record", row).put("coverage", coverage).put("capacity", balance)
            .put("allocations", JSONArray(allocations)).put("refunds", JSONArray(returned)).put("compatibility", anchor)
    }

    private fun review(command: JSONObject): JSONObject {
        fun checked(ref: JSONObject): JSONObject {
            check(ref.text("teamId") == SAMPLE_FINANCE_TEAM && ref.text("organizationId") == SAMPLE_FINANCE_ORG)
            return JSONObject().put("reference", ref).put("role", "business").put("authorityVersion", "1")
                .put("catalogSchemaVersion", "1").put("schemaVersion", "1").put("recordVersion", "1")
        }
        check(command.obj("issuer").financeSame(payment.draftAt("authority.issuer")))
        val payer = command.obj("payer").optJSONObject("reference")
        return JSONObject().put("debtor", checked(command.getJSONObject("debtor")))
            .put("payer", payer?.let(::checked) ?: JSONObject.NULL).put("attachment", JSONObject.NULL)
    }

    fun write(path: String, command: JSONObject, receipts: MutableMap<String, JSONObject>): JSONObject {
        val key = command.text("key")
        check(command.text("ledgerId") == SAMPLE_FINANCE_LEDGER && financeId(key) && key !in receipts)
        if (path == "settlements/review") return review(command)
        val action = PaymentOperation.entries.single { it.endpoint == path }
        val id = command.text(action.result)
        val operation = java.util.UUID.randomUUID().toString()
        check(financeId(id))
        if (action != PaymentOperation.Record) check(command.text("expectedThroughSequence") == sequence)
        if (action == PaymentOperation.Record || action == PaymentOperation.Refund) {
            val evidence = command.getJSONObject("evidence")
            check(evidence.financeSame(FinanceCommitment.observation(SAMPLE_FINANCE_TEAM, evidence.text("reference"))))
        }
        val value = command.draftSet("id", id).draftSet("operationId", operation)
        fun row(field: String) = record(value, action.action, (++number).toString(), command.text(field))
        when (action) {
            PaymentOperation.Record -> {
                check(command.obj("reviewed").financeSame(review(command)))
                value.put("authority", payment.obj("authority")).put("economicDebtor", command.obj("debtor"))
                receivedRows += row("receivedDate")
            }
            PaymentOperation.Allocate -> {
                check(command.text("invoiceId") == SAMPLE_PREPARATION && command.has("disputedAmount"))
                applications += row("effectiveDate").put("reversal", JSONObject.NULL)
            }
            PaymentOperation.Reverse -> {
                val selected = applications.single { it.obj("value").id == command.text("allocationId") }
                check(selected.isNull("reversal"))
                selected.put("reversal", row("effectiveDate"))
            }
            PaymentOperation.Refund -> refunds += row("refundedDate")
        }
        receipts[key] = JSONObject().put("id", operation).put("contractVersion", 1).put("ledgerId", SAMPLE_FINANCE_LEDGER)
            .put("outcome", "committed").put("action", action.action).put("resultId", id).put("key", key)
            .put("inputHash", FinanceCommitment.hash(action.action, command))
        // Exercise recovery from a lost response, without a second write.
        throw PageFailure("HTTP_503")
    }
}

package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** The first dispute commits on the server and loses its response. Retrying must use the exact same operation. */
internal class ExampleDisputes(private val invoice: JSONObject) {
    private val history = mutableListOf<JSONObject>()
    private val receipts = mutableMapOf<String, JSONObject>()
    private val stamp = "2026-12-21T14:00:00.000Z"
    private var sequence = 5

    private fun prefix(): JSONObject {
        val coverage = JSONObject().put("ledgerId", SAMPLE_FINANCE_LEDGER).put("teamId", SAMPLE_FINANCE_TEAM)
            .put("organizationId", SAMPLE_FINANCE_ORG).put("protocol", "native-disputes-v1")
            .put("scope", "recorded_native_only").put("state", "complete").put("origin", "native_ledger_genesis")
            .put("externalDisputes", "not_assessed").put("unrecordedDisputes", "not_assessed")
            .put("throughSequence", sequence.toString()).put("effectiveThrough", stamp).put("knownThrough", stamp)
            .put("commitment", "d".repeat(64))
        val active = history.filter { it.isNull("resolution") }.map { it.obj("dispute") }
        val total = active.flatMap { it.rows("components") }.sumOf { financeAmount(it.obj("money"), "GBP") }
        val money = JSONObject().put("currency", "GBP").put("amount", total.toPlainString())
        val state = JSONObject().put("invoiceId", invoice.id).put("invoiceEvidenceHash", invoice.text("evidenceHash"))
            .put("disputedGross", money).put("activeDisputeIds", JSONArray(active.map { it.id }))
        return JSONObject().put("coverage", coverage).put("invoiceIds", JSONArray().put(invoice.id))
            .put("invoices", JSONArray().put(state)).put("history", JSONArray(history))
    }

    fun answer(route: String, body: String?): JSONObject {
        if (route.endsWith("/disputes")) return prefix()
        val command = JSONObject(requireNotNull(body))
        val kind = route.substringAfterLast("/")
        val key = command.text("key")
        val action = "dispute.$kind"
        check(command.text("invoiceId") == invoice.id && command.text("invoiceEvidenceHash") == invoice.text("evidenceHash"))
        check(command.text("ledgerId") == SAMPLE_FINANCE_LEDGER && financeId(key))
        receipts[key]?.let {
            check(FinanceCommitment.matches(it, action, command))
            return JSONObject().put("receipt", it)
        }
        check(command.text("expectedThroughSequence") == sequence.toString())
        val creation = kind == "record"
        val id = command.text(if (creation) "disputeId" else "resolutionId")
        val op = UUID.randomUUID().toString()
        val item = JSONObject().put("id", id).put("operationId", op).put("ledgerId", SAMPLE_FINANCE_LEDGER)
        for (field in listOf("invoiceId", "invoiceEvidenceHash", "effectiveDate", "reason", "evidence")) item.put(field, command.get(field))
        val event = JSONObject().put("entityId", id).put("ledgerId", SAMPLE_FINANCE_LEDGER).put("operationId", op)
            .put("kind", action).put("knownAt", stamp).put("effectiveAt", command.text("effectiveDate") + "T00:00:00.000Z")
            .put("sequence", (++sequence).toString())
        val occurrence = JSONObject().put("event", event)
        if (creation) {
            val parts = command.rows("components")
            check(parts.size == 1 && parts.first().text("kind") == "net")
            check(financeAmount(parts.first().obj("money"), "GBP") <= "23.40".toBigDecimal())
            item.put("currency", "GBP").put("components", JSONArray(parts))
            history.add(JSONObject().put("dispute", item).put("recorded", occurrence).put("resolution", JSONObject.NULL))
        } else {
            val target = history.single { it.obj("dispute").id == command.text("disputeId") }
            check(target.isNull("resolution"))
            target.put("resolution", occurrence.put("value", item.put("disputeId", command.text("disputeId"))))
        }
        val receipt = JSONObject().put("id", op).put("outcome", "committed").put("resultId", id).put("action", action)
            .put("ledgerId", SAMPLE_FINANCE_LEDGER).put("key", key).put("contractVersion", 1)
            .put("inputHash", FinanceCommitment.hash(action, command))
        receipts[key] = receipt
        if (receipts.size == 1) throw PageFailure("HTTP_503")
        return JSONObject().put("receipt", receipt)
    }
}

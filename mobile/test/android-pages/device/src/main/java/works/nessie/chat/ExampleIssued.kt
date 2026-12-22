package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal const val SAMPLE_CREDIT = "3dc04d07-11ac-4665-8db3-0d850611df32"

/** Exercise a frozen invoice, its partially allocated credit and the separate live dispute history. */
internal class ExampleIssued(draft: JSONObject, private val issuer: JSONObject) {
    private val stamp = "2026-12-21T13:41:00.000Z"
    private val ledger = JSONObject().put("teamId", SAMPLE_FINANCE_TEAM).put("organizationId", SAMPLE_FINANCE_ORG)
        .put("kind", "native").put("ledgerId", SAMPLE_FINANCE_LEDGER)
    private val original = JSONObject(draft.obj("content").toString())
    private val client = original.draftAt("billTo.reference")
    private val invoice = row(false)
    private val credit = row(true)
    private val disputes = ExampleDisputes(invoice)

    private fun money(amount: String) = JSONObject().put("currency", "GBP").put("amount", amount)
    private fun row(credit: Boolean): JSONObject {
        val id = if (credit) SAMPLE_CREDIT else SAMPLE_PREPARATION
        val amount = if (credit) "6.00" else "23.40"
        val line = JSONObject().put("lineId", original.rows("lines").first().text("lineId"))
            .put("grossAmount", amount).put("netAmount", amount).put("taxComponents", JSONArray())
        val calc = JSONObject().put("currency", "GBP").put("grossAmount", amount).put("netAmount", amount)
            .put("taxAmount", "0.00").put("lines", JSONArray().put(line))
        return JSONObject().put("id", id).put("kind", if (credit) "credit" else "invoice")
            .put("number", if (credit) "CN-1043" else "INV-1042").put("issueDate", "2026-12-01")
            .put("content", original).put("economicDebtor", client).put("calculation", calc)
            .put("association", JSONObject().put("documentId", id).put("client", client))
            .put("authority", JSONObject().put("issuer", issuer.obj("reference")).put("ledger", ledger))
            .put("issuerConfiguration", issuer).put("evidenceHash", if (credit) "b".repeat(64) else "a".repeat(64))
            .put("operationId", if (credit) "39c3a64e-2d21-43cb-96fb-baade05920c2" else "f66f87c5-0d92-4470-928a-6990d1e564d7")
            .apply { if (credit) put("originalInvoiceId", SAMPLE_PREPARATION).put("reason", "Partial fare reduction") }
    }

    private fun event(value: JSONObject) = JSONObject().put("kind", value.text("kind") + ".issue")
        .put("entityId", value.id).put("operationId", value.text("operationId")).put("ledgerId", SAMPLE_FINANCE_LEDGER)
        .put("sequence", if (value.id == SAMPLE_PREPARATION) "2" else "3")
        .put("knownAt", "2026-12-01T12:00:00.000Z").put("effectiveAt", "2026-12-01T12:00:00.000Z")

    private fun record(value: JSONObject) = JSONObject().put("value", value).put("event", event(value))
        .put("associationEvent", event(value)).put("dueDate", "2026-12-15")

    fun answer(uri: Uri, route: String, body: String?): JSONObject {
        if (route.startsWith("invoices/$SAMPLE_PREPARATION/disputes")) return disputes.answer(route, body)
        val request = body?.let { JSONObject(it) } ?: JSONObject()
        val ref = request.optJSONObject("snapshot") ?: JSONObject(uri.queryParameterNames.associateWith { uri.getQueryParameter(it) })
        val point = JSONObject().put("ledgerId", SAMPLE_FINANCE_LEDGER).put("organizationId", SAMPLE_FINANCE_ORG)
            .put("teamId", SAMPLE_FINANCE_TEAM).put("throughSequence", "5").put("knownThrough", stamp).put("effectiveThrough", stamp)
        require(ref.text("ledgerId") == SAMPLE_FINANCE_LEDGER)
        for (key in boundaryKeys) if (ref.has(key)) require(ref.text(key) == point.text(key))
        val coverage = JSONObject().put("point", point).put("basis", "native_recorded_only").put("externalBooks", "not_assessed")
        for (key in listOf("principal", "associations", "payments", "credits", "refunds")) coverage.put(key, "complete")
        val value = if (route.startsWith("credits/") || route == "allocations/query" ||
            route.endsWith(credit.text("operationId"))) credit else invoice
        val result = JSONObject().put("coverage", coverage).put("labels", "historical_document_evidence")
        return when (route) {
            "invoices/query", "credits/query" -> {
                val filter = request.optJSONObject("filter")
                val list = JSONArray()
                if (filter == null || filter.obj("client").financeSame(client)) list.put(value)
                val page = JSONObject().put("coverage", "exhausted").put("nextAfterId", JSONObject.NULL)
                    .put("documents", list).put("throughSequence", "5")
                result.put("snapshot", point).put("page", page).put("nextCursor", JSONObject.NULL)
                    .put("filter", filter ?: JSONObject.NULL).put("sourceIdentity", "c".repeat(64))
            }
            "invoices/$SAMPLE_PREPARATION", "credits/$SAMPLE_CREDIT" -> result.put("document", record(value))
            "invoices/$SAMPLE_PREPARATION/balance" -> {
                require(boundaryKeys.all(ref::has))
                result.put("document", record(value)).put("balance", JSONObject().put("invoiceId", value.id)
                    .put("basis", "complete_native_ledger").put("throughSequence", "5").put("gross", money("23.40"))
                    .put("activePayments", money("10.00")).put("activeCredits", money("4.00")).put("outstanding", money("9.40")))
            }
            "allocations/query" -> result.put("record", record(value)).put("capacity", JSONObject()
                .put("throughSequence", "5").put("source", request.getJSONObject("source")).put("original", money("6.00"))
                .put("activeAllocated", money("4.00")).put("recordedRefunds", money("0.00")).put("available", money("2.00")))
            "operation-ids/" + value.text("operationId") -> {
                require(boundaryKeys.all(ref::has))
                JSONObject().put("snapshot", point).put("absence", JSONObject.NULL)
                    .put("receipt", event(value).put("id", value.text("operationId")).put("action", value.text("kind") + ".issue")
                        .put("resultId", value.id).put("outcome", "committed"))
            }
            else -> throw PageFailure("HTTP_404")
        }
    }
}

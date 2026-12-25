package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID

internal fun PageSession.dispute(key: String, vararg fields: Pair<String, Any?>) = docText("disputes.$key", *fields)

internal class DisputeHistory(val coverage: JSONObject, val total: JSONObject, val rows: List<DisputeEntry>) {
    val today = coverage.text("effectiveThrough").take(10)
}

internal class DisputeEntry(val dispute: JSONObject, val resolution: JSONObject?, val amount: BigDecimal)
internal class DisputePart(val label: String, val spec: JSONObject, val maximum: BigDecimal)

internal class InvoiceDisputes(val read: IssuedRead, val invoice: JSONObject, val firstDay: String) {
    private val session = read.session
    private val path = "$FINANCE_API/native/invoices/" + invoice.id + "/disputes"
    val currency = invoice.obj("calculation").text("currency")

    suspend fun history(): DisputeHistory {
        val ledger = requireNotNull(read.books.ledger)
        val data = session.get(clientsQuery(path, mapOf("ledgerId" to ledger)))
        val point = data.obj("coverage")
        val state = data.rows("invoices").singleOrNull()
        val history = data.rows("history")
        require(point.text("organizationId") == session.route.organization && point.text("teamId") == session.route.team &&
            point.text("ledgerId") == ledger && point.text("protocol") == "native-disputes-v1" &&
            point.text("state") == "complete" && point.text("scope") == "recorded_native_only" &&
            point.text("origin") == "native_ledger_genesis" && point.text("externalDisputes") == "not_assessed" &&
            point.text("unrecordedDisputes") == "not_assessed" && point.text("commitment").length == 64 &&
            validDocumentBound("throughSequence", point.text("throughSequence")) && point.text("throughSequence") != "0" &&
            point.text("effectiveThrough") == point.text("knownThrough") && parseTime(point.text("knownThrough")) != null &&
            data.getJSONArray("invoiceIds").let { it.length() == 1 && it.getString(0) == invoice.id } &&
            data.getJSONArray("invoices").length() == 1 && state != null && state.text("invoiceId") == invoice.id &&
            state.text("invoiceEvidenceHash") == invoice.text("evidenceHash") &&
            history.size == data.getJSONArray("history").length() && history.size <= 512)
        val rows = history.map { entry(it, point) }
        val open = rows.filter { it.resolution == null }
        val active = state.getJSONArray("activeDisputeIds")
        val total = state.obj("disputedGross")
        require(rows.distinctBy { it.dispute.id }.size == rows.size && open.size == active.length() &&
            open.map { it.dispute.id }.toSet() == (0 until active.length()).map(active::getString).toSet() &&
            financeAmount(total, currency).compareTo(open.sumOf { it.amount }) == 0)
        return DisputeHistory(point, total, rows.reversed())
    }

    private fun valid(item: JSONObject, event: JSONObject, kind: String, point: JSONObject): Boolean =
        financeId(item.id) && item.text("ledgerId") == read.books.ledger && item.text("invoiceId") == invoice.id &&
            item.text("invoiceEvidenceHash") == invoice.text("evidenceHash") &&
            item.obj("evidence").text("kind") == "human_recorded_statement" && item.obj("evidence").text("reference").isNotBlank() &&
            item.text("reason").isNotBlank() && runCatching { LocalDate.parse(item.text("effectiveDate")) }.isSuccess &&
            item.text("operationId") == event.text("operationId") && financeId(event.text("operationId")) &&
            event.text("kind") == "dispute.$kind" && financeRecorded(event, point)

    private fun entry(row: JSONObject, point: JSONObject): DisputeEntry {
        val dispute = row.obj("dispute")
        val resolution = row.obj("resolution").optJSONObject("value")
        val parts = dispute.rows("components")
        require(valid(dispute, row.draftAt("recorded.event"), "record", point) && dispute.text("currency") == currency &&
            parts.size in 1..1000 && parts.size == dispute.getJSONArray("components").length() &&
            row.has("resolution") && (row.isNull("resolution") || (resolution != null &&
                resolution.text("disputeId") == dispute.id && valid(resolution, row.draftAt("resolution.event"), "resolve", point))))
        val amount = parts.sumOf { financeAmount(it.obj("money"), currency).also { value -> require(value.signum() > 0) } }
        return DisputeEntry(dispute, resolution, amount)
    }

    fun parts(): List<DisputePart> = buildList {
        val inputs = invoice.obj("content").rows("lines").associateBy { it.text("lineId") }
        for ((position, row) in invoice.obj("calculation").rows("lines").withIndex()) {
            val line = inputs[row.text("lineId")] ?: JSONObject()
            val rates = line.draftAt("tax.value").rows("components")
            val net = JSONObject().put("amount", row.text("netAmount"))
            for (component in listOf(net) + row.rows("taxComponents")) {
                val id = component.text("componentId")
                val rate = rates.firstOrNull { it.text("componentId") == id }?.text("ratePercent").orEmpty()
                val money = JSONObject().put("currency", currency).put("amount", component.text("amount"))
                val maximum = runCatching { financeAmount(money, currency) }.getOrNull() ?: continue
                if (maximum.signum() <= 0) continue
                val spec = JSONObject().put("kind", if (id.isEmpty()) "net" else "tax")
                    .put("lineId", row.text("lineId")).put("componentId", id).put("money", money)
                val name = line.obj("description").text("value").ifEmpty { (position + 1).toString() }
                val tax = if (rate.isEmpty()) "taxPartWithoutRate" else "taxPart"
                val label = session.dispute(if (id.isEmpty()) "netPart" else tax,
                    "line" to name, "rate" to rate, "amount" to financeAmount(money, session.copy.locale))
                add(DisputePart(label, spec, maximum))
            }
        }
    }

    suspend fun submit(command: JSONObject, current: () -> Boolean) {
        val resolving = command.has("resolutionId")
        val kind = if (resolving) "resolve" else "record"
        require(current())
        val receipt = session.post("$path/$kind", command).obj("receipt")
        require(current() && receipt.text("resultId") == command.text(if (resolving) "resolutionId" else "disputeId") &&
            FinanceCommitment.matches(receipt, "dispute.$kind", command))
    }

    fun failure(error: Exception) = when ((error as? PageFailure)?.detail?.text("code")) {
        "FINANCE_NATIVE_DISPUTE_STALE_PREFIX", "FINANCE_NATIVE_DISPUTE_ALREADY_RESOLVED" -> "changed"
        "FINANCE_NATIVE_DISPUTE_CAPACITY_EXCEEDED" -> "capacity"
        "FINANCE_NATIVE_DISPUTE_PARTITION_CONFLICT" -> "allocationConflict"
        "FINANCE_NATIVE_DISPUTE_INVALID_DATE" -> "invalidDate"
        else -> "unconfirmed"
    }
}

internal data class DisputeInput(
    val date: String, val reason: String = "", val reference: String = "", val amounts: Map<Int, String> = emptyMap(),
) {
    fun request(owner: InvoiceDisputes, history: DisputeHistory, target: JSONObject?, parts: List<DisputePart>): JSONObject? {
        val minDay = target?.text("effectiveDate") ?: owner.firstDay
        if (runCatching { LocalDate.parse(date) }.isFailure || date < minDay || date > history.today ||
            reason.trim().length !in 1..500 || reference.trim().length !in 1..500) return null
        val id = UUID.randomUUID().toString()
        val evidence = JSONObject().put("kind", "human_recorded_statement").put("reference", reference.trim())
        val base = JSONObject().put("contractVersion", 1).put("key", UUID.randomUUID().toString())
            .put("ledgerId", owner.read.books.ledger).put("invoiceId", owner.invoice.id)
            .put("invoiceEvidenceHash", owner.invoice.text("evidenceHash")).put("expectedThroughSequence", history.coverage.text("throughSequence"))
            .put("effectiveDate", date).put("reason", reason.trim()).put("evidence", evidence).put("disputeId", target?.id ?: id)
        if (target != null) return base.put("resolutionId", id)
        val selected = JSONArray()
        val scale = recordFinanceScales[owner.currency] ?: return null
        for ((index, part) in parts.withIndex()) {
            val raw = amounts[index].orEmpty().trim()
            if (raw.isEmpty()) continue
            val amount = financeDecimal(raw, scale) ?: return null
            if (amount.toBigDecimal().let { it.signum() <= 0 || it > part.maximum }) return null
            selected.put(part.spec.draftSet("money.amount", amount))
        }
        return if (selected.length() in 1..1000) base.put("components", selected) else null
    }
}

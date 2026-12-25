package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.math.BigDecimal
import java.time.LocalDate

internal class SettlementBook(
    val session: PageSession, val sessionId: String, val books: FinanceBooks, val issuer: JSONObject?, val admitted: Set<String>,
) {
    val ledger = requireNotNull(books.ledger)
    val stamp = listOf(ledger, issuer?.text("issuerId"), issuer?.optLong("configurationVersion"), admitted.sorted())

    companion object {
        private val actions = setOf("settlement.record", "allocation.create", "allocation.reverse", "refund.record")

        suspend fun read(session: PageSession, sessionId: String, books: FinanceBooks): SettlementBook = coroutineScope {
            val mayRecord = books.allows("issuer") && books.allows("settlement", "create")
            val capsTask = async {
                try {
                    val data = session.financeRead(books.entities.path("native/settlements/capabilities"))
                    val rows = data.getJSONArray("actions")
                    require(data.text("ledgerId") == books.ledger && rows.length() <= actions.size)
                    (0 until rows.length()).map { rows.getString(it) }.toSet().also { require(actions.containsAll(it)) }
                } catch (failure: PageFailure) {
                    if (failure.code != "HTTP_404") throw failure
                    emptySet()
                }
            }
            val issuerTask = if (mayRecord) {
                async<Result<JSONObject>> {
                    try {
                        Result.success(session.page(books.entities.path("$FINANCE_API/native/issuer?ledgerId=" + books.ledger)))
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        Result.failure(error)
                    }
                }
            } else null
            val allowed = capsTask.await()
            var issuer: JSONObject? = null
            if (books.allows("issuer") && "settlement.record" in allowed) {
                val reply = issuerTask?.await()?.getOrThrow()
                    ?: session.page(books.entities.path("$FINANCE_API/native/issuer?ledgerId=" + books.ledger))
                require(reply.has("data"))
                if (!reply.isNull("data")) {
                    val ref = reply.draftAt("data.configuration.reference")
                    require(ref.text("teamId") == session.route.team && ref.text("organizationId") == session.route.organization &&
                        financeId(ref.text("issuerId")) && ref.optLong("configurationVersion") > 0)
                    issuer = ref
                }
            } else {
                issuerTask?.cancel()
            }
            SettlementBook(session, sessionId, books, issuer, allowed)
        }
    }

    fun allows(action: String) = action in admitted && (action != "settlement.record" || issuer != null)

    private fun scoped(data: JSONObject) =
        data.text("teamId") == session.route.team && data.text("organizationId") == session.route.organization

    fun selected(point: JSONObject, bounds: Map<String, String>) = scoped(point) && point.text("ledgerId") == ledger &&
        boundaryKeys.all { validDocumentBound(it, point.text(it)) } && bounds.all { (name, value) -> point.text(name) == value }

    fun recorded(row: JSONObject, point: JSONObject, action: String): Boolean {
        val event = row.obj("event")
        val value = row.obj("value")
        return financeRecorded(event, point) && event.text("kind") == action && financeId(value.id) &&
            financeId(event.text("operationId")) && value.text("operationId") == event.text("operationId")
    }

    fun withinBooks(value: JSONObject): Boolean {
        val authority = value.obj("authority")
        return financeLedgerMatches(session, authority.obj("ledger"), ledger) && scoped(authority.obj("issuer")) &&
            financeId(authority.obj("issuer").text("issuerId")) && runCatching {
                session.clientFilter(value.obj("economicDebtor").toString())
            }.isSuccess
    }

    fun validPayment(row: JSONObject, point: JSONObject): Boolean {
        val value = row.obj("value")
        val payer = value.obj("payer")
        val money = value.obj("money")
        return recorded(row, point, "settlement.record") && withinBooks(value) &&
            runCatching { LocalDate.parse(value.text("receivedDate")) }.isSuccess && payer.text("description").isNotBlank() &&
            (payer.isNull("reference") || runCatching { session.clientFilter(payer.obj("reference").toString()) }.isSuccess) &&
            value.obj("evidence").text("reference").isNotBlank() && financeAmount(money, money.text("currency")).signum() > 0
    }

    private fun validCoverage(data: JSONObject, bounds: Map<String, String>): Boolean {
        val coverage = data.obj("coverage")
        return selected(data.obj("snapshot"), bounds) && data.obj("snapshot").financeSame(coverage.obj("point")) &&
            coverage.text("settlements") == "complete" && coverage.text("basis") == "native_recorded_only" &&
            coverage.text("externalBooks") == "not_assessed" && data.text("evidenceMeaning") == "recorded_observation" &&
            data.text("bankExecution") == "not_performed"
    }

    suspend fun inventory(route: SettlementAddress): JSONObject {
        val filter = route.client?.let { JSONObject().put("basis", "economic_debtor").put("client", JSONObject(it.reference)) }
        val query = JSONObject().put("snapshot", JSONObject(route.bounds).put("ledgerId", ledger))
            .put("filter", filter ?: JSONObject.NULL).put("cursor", route.trail.lastOrNull()).put("limit", 25)
        val data = session.post("$FINANCE_API/native/settlements/query", query)
        val point = data.obj("snapshot")
        val rows = data.rows("settlements")
        val matches = if (filter == null) data.has("filter") && data.isNull("filter") else filter.financeSame(data.optJSONObject("filter"))
        val next = data.text("nextCursor")
        require(validCoverage(data, route.bounds) && data.text("sourceIdentity").length == 64 && matches &&
            rows.size == data.getJSONArray("settlements").length() && rows.size <= 25 &&
            rows.distinctBy { it.obj("value").id }.size == rows.size && rows.all { row ->
                validPayment(row, point) && (filter == null || row.draftAt("value.economicDebtor").financeSame(filter.obj("client")))
            } && data.has("nextCursor") && if (data.isNull("nextCursor")) data.text("pageCoverage") == "exhausted"
            else data.text("pageCoverage") == "page" && next.length in 1..4096 && next !in route.trail)
        return data
    }

    suspend fun receipt(id: String): JSONObject {
        val data = session.get("$FINANCE_API/native/settlements/$id?ledgerId=$ledger")
        val row = data.obj("settlement")
        require(validCoverage(data, emptyMap()) && validPayment(row, data.obj("snapshot")) && row.obj("value").id == id)
        return row.obj("value")
    }
}

internal class PaymentSource(val book: SettlementBook, val id: String, val credit: JSONObject? = null) {
    val kind = if (credit == null) "settlement" else "credit"
    val reference = JSONObject().put("kind", kind).put(kind + "Id", id)

    suspend fun capacity(bounds: Map<String, String> = emptyMap()): JSONObject {
        val snapshot = JSONObject(bounds).put("ledgerId", book.ledger)
        val data = book.session.post("$FINANCE_API/native/allocations/query", JSONObject().put("snapshot", snapshot).put("source", reference))
        val point = data.draftAt("coverage.point")
        val record = data.obj("record")
        val value = record.obj("value")
        val anchor = data.obj("compatibility")
        val authority = anchor.obj("authority")
        val capacity = data.obj("capacity")
        val currency = anchor.text("currency")
        require(book.selected(point, bounds) && completeFinanceCoverage(data.obj("coverage"), point) &&
            value.id == id && validSource(record, point) && capacity.obj("source").financeSame(reference) &&
            capacity.text("throughSequence") == point.text("throughSequence") && anchor.text("basis") == "immutable_economic_anchors" &&
            anchor.obj("economicDebtor").financeSame(value.obj("economicDebtor")) &&
            financeLedgerMatches(book.session, authority.obj("ledger"), book.ledger) &&
            authority.obj("issuer").financeSame(value.draftAt("authority.issuer")))
        val money = credit?.obj("calculation") ?: value.obj("money")
        val amount = money.text(if (credit == null) "amount" else "grossAmount")
        val original = financeAmount(capacity.obj("original"), currency)
        val allocated = financeAmount(capacity.obj("activeAllocated"), currency)
        val refunds = financeAmount(capacity.obj("recordedRefunds"), currency)
        val remaining = financeAmount(capacity.obj("available"), currency)
        require(money.text("currency") == currency && amount == capacity.obj("original").text("amount") &&
            original.compareTo(allocated + refunds + remaining) == 0 &&
            total(data, "allocations", "allocation.create", currency, point).compareTo(allocated) == 0 &&
            total(data, "refunds", "refund.record", currency, point).compareTo(refunds) == 0)
        return data
    }

    private fun validSource(record: JSONObject, point: JSONObject): Boolean {
        val value = record.obj("value")
        if (credit == null) return !value.has("kind") && book.validPayment(record, point)
        return book.recorded(record, point, "credit.issue") && book.withinBooks(value) &&
            value.text("kind") == "credit" && value.text("evidenceHash") == credit.text("evidenceHash") &&
            value.obj("economicDebtor").financeSame(credit.obj("economicDebtor")) && value.obj("authority").financeSame(credit.obj("authority"))
    }

    private fun total(data: JSONObject, field: String, action: String, currency: String, point: JSONObject): BigDecimal {
        val rows = data.rows(field)
        require(rows.size == data.getJSONArray(field).length() && rows.distinctBy { it.obj("value").id }.size == rows.size)
        var sum = BigDecimal.ZERO
        for (row in rows) {
            val value = row.obj("value")
            val amount = financeAmount(value.obj("money"), currency)
            require(amount.signum() > 0 && book.recorded(row, point, action) && value.text("ledgerId") == book.ledger &&
                value.obj("source").financeSame(reference))
            if (action == "refund.record") {
                LocalDate.parse(value.text("refundedDate"))
                require(value.obj("evidence").text("reference").isNotBlank())
            } else {
                LocalDate.parse(value.text("effectiveDate"))
                require(financeId(value.text("invoiceId")))
                if (!value.isNull("disputedAmount")) require(financeAmount(value.obj("disputedAmount"), currency) <= amount)
                if (!row.isNull("reversal")) {
                    val removal = row.obj("reversal")
                    require(book.recorded(removal, point, "allocation.reverse") && removal.obj("value").text("allocationId") == value.id &&
                        removal.obj("event").text("sequence").toLong() > row.obj("event").text("sequence").toLong())
                    LocalDate.parse(removal.obj("value").text("effectiveDate"))
                    continue
                }
            }
            sum += amount
        }
        return sum
    }
}

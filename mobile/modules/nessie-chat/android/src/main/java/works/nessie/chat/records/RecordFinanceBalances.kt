package works.nessie.chat

import android.os.SystemClock
import org.json.JSONObject
import java.math.BigDecimal

internal val recordFinanceScales = receiptCurrencies.associateWith { when (it) { "JPY" -> 0; "KWD" -> 3; else -> 2 } }
private const val FINANCE_NATIVE = "/api/v1/finance/native"

internal data class RecordFinanceAmounts(
    val outstanding: BigDecimal = BigDecimal.ZERO,
    val payments: BigDecimal = BigDecimal.ZERO,
    val credits: BigDecimal = BigDecimal.ZERO,
) {
    operator fun plus(other: RecordFinanceAmounts) = RecordFinanceAmounts(
        outstanding + other.outstanding, payments + other.payments, credits + other.credits,
    )
}

internal data class RecordFinanceSummary(
    val knownThrough: String,
    val amounts: Map<String, RecordFinanceAmounts>,
    val net: Map<String, BigDecimal>?,
    val schedule: List<RecordFinanceSchedule>?,
)

/** Ten full pages and more to come: no total is shown rather than a partial one. */
internal class RecordFinanceTooMany : IllegalStateException("Incomplete finance inventory")

private data class RecordFinanceInventory(
    val point: JSONObject,
    val records: Map<String, JSONObject>,
)

internal fun completeFinanceCoverage(coverage: JSONObject, point: JSONObject) =
    coverage.obj("point").financeSame(point) && coverage.text("basis") == "native_recorded_only" &&
        coverage.text("externalBooks") == "not_assessed" &&
        listOf("principal", "associations", "payments", "credits", "refunds").all { coverage.text(it) == "complete" }

internal fun financeAmount(money: JSONObject, currency: String): BigDecimal {
    val raw = money.text("amount")
    require(money.text("currency") == currency && raw.matches(Regex("""(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,3})?""")))
    val amount = raw.toBigDecimal()
    require(amount.scale() <= recordFinanceScales.getValue(currency))
    return amount
}

private suspend fun <T> optionalFinanceRead(read: suspend () -> T): T? = try {
    read()
} catch (cancelled: kotlinx.coroutines.CancellationException) {
    throw cancelled
} catch (_: Exception) { null }

internal fun financeSnapshot(point: JSONObject) =
    listOf("ledgerId", "throughSequence", "knownThrough", "effectiveThrough").map { it to point.text(it) }

internal fun financeLedgerMatches(session: PageSession, authority: JSONObject, ledgerId: String): Boolean =
    authority.text("kind") == "native" && authority.text("ledgerId") == ledgerId &&
        authority.text("organizationId") == session.route.organization && authority.text("teamId") == session.route.team

private suspend fun readFinanceInventory(
    session: PageSession, reference: Map<String, String>?, ledgerId: String, expires: Long,
    kind: String, basis: String, at: JSONObject? = null,
): RecordFinanceInventory {
    val settlement = kind == "settlement"
    val filter = reference?.let { clientsBody("basis" to basis, "client" to JSONObject(it)) }
    val records = linkedMapOf<String, JSONObject>()
    val cursors = mutableSetOf<String>()
    var point = at
    var cursor = ""
    var identity = ""
    for (index in 0 until 10) {
        require(session.active() && SystemClock.elapsedRealtime() < expires)
        val body = clientsBody("snapshot" to (point?.let { JSONObject(financeSnapshot(it).toMap()) }
            ?: clientsBody("ledgerId" to ledgerId)), "filter" to (filter ?: JSONObject.NULL), "limit" to 100)
        if (cursor.isNotEmpty()) body.put("cursor", cursor)
        val response = session.post("$FINANCE_NATIVE/${kind}s/query", body)
        require(session.active() && SystemClock.elapsedRealtime() < expires)
        val received = response.obj("snapshot")
        val source = response.text("sourceIdentity")
        val page = response.obj("page")
        val coverage = response.obj("coverage")
        require(received.text("organizationId") == session.route.organization &&
            received.text("teamId") == session.route.team && received.text("ledgerId") == ledgerId &&
            received.text("throughSequence").matches(Regex("(?:0|[1-9][0-9]{0,29})")) &&
            parseTime(received.text("knownThrough")) != null &&
            received.text("knownThrough") == received.text("effectiveThrough") &&
            (point == null || received.financeSame(point)) && source.length == 64 &&
            (identity.isEmpty() || source == identity) && response.has("filter") &&
            (if (filter == null) response.isNull("filter") else response.obj("filter").financeSame(filter)) &&
            coverage.obj("point").financeSame(received))
        if (settlement) require(coverage.text("settlements") == "complete")
        else require(completeFinanceCoverage(coverage, received) &&
            page.text("throughSequence") == received.text("throughSequence"))
        identity = source
        point = received
        val raw = if (settlement) response.optJSONArray("settlements") else page.optJSONArray("documents")
        val rows = requireNotNull(raw).rows()
        require(raw.length() == rows.size && rows.size <= 100)
        rows.forEach { row ->
            val value = if (settlement) row.obj("value") else row
            val debtor = if (basis == "economic_debtor") value.obj("economicDebtor")
                else value.obj("association").obj("client")
            require(segment(value.id).isNotEmpty() && value.id !in records &&
                (settlement || value.text("kind") == kind) &&
                financeLedgerMatches(session, value.obj("authority").obj("ledger"), ledgerId) &&
                (reference == null || debtor.financeSame(JSONObject(reference))))
            records[value.id] = value
        }
        val state = if (settlement) response.text("pageCoverage") else page.text("coverage")
        if (state == "exhausted") {
            require(response.has("nextCursor") && response.isNull("nextCursor") &&
                (settlement || page.isNull("nextAfterId")))
            return RecordFinanceInventory(received, records)
        }
        cursor = response.text("nextCursor")
        require(state == "page" && rows.size == 100 && cursor.isNotEmpty() && cursors.add(cursor) &&
            (settlement || page.text("nextAfterId") == rows.last().id))
    }
    throw RecordFinanceTooMany()
}

internal suspend fun readRecordFinanceBalances(
    session: PageSession, reference: Map<String, String>?, ledgerId: String, expires: Long, canSchedule: Boolean,
): RecordFinanceSummary {
    fun active() = require(session.active() && SystemClock.elapsedRealtime() < expires)
    val inventory = readFinanceInventory(session, reference, ledgerId, expires, "invoice", "reviewed_association")
    val fixed = inventory.point
    val invoices = inventory.records
    val amounts = mutableMapOf<String, RecordFinanceAmounts>()
    invoices.forEach { (id, invoice) ->
        active()
        val read = session.get(clientsQuery("$FINANCE_NATIVE/invoices/" + segment(id) + "/balance",
            *financeSnapshot(fixed).toTypedArray()))
        active()
        val balance = read.obj("balance")
        val calculation = invoice.obj("calculation")
        val currency = calculation.text("currency")
        require(completeFinanceCoverage(read.obj("coverage"), fixed) &&
            read.obj("document").obj("value").financeSame(invoice) && balance.text("basis") == "complete_native_ledger" &&
            balance.text("invoiceId") == id && balance.text("throughSequence") == fixed.text("throughSequence") &&
            balance.obj("gross").text("amount") == calculation.text("grossAmount"))
        val row = RecordFinanceAmounts(financeAmount(balance.obj("outstanding"), currency),
            financeAmount(balance.obj("activePayments"), currency), financeAmount(balance.obj("activeCredits"), currency))
        require(financeAmount(balance.obj("gross"), currency)
            .compareTo(row.outstanding + row.payments + row.credits) == 0)
        amounts[currency] = (amounts[currency] ?: RecordFinanceAmounts()) + row
    }
    val net = if (reference == null) null else optionalFinanceRead {
        readFinanceNet(session, reference, ledgerId, expires, inventory, amounts)
    }
    val schedule = if (canSchedule) optionalFinanceRead {
        readRecordFinanceSchedule(session, reference, ledgerId, fixed, invoices, amounts, expires)
    } else null
    return RecordFinanceSummary(fixed.text("knownThrough"), amounts, net, schedule)
}


private suspend fun readFinanceNet(
    session: PageSession, reference: Map<String, String>, ledgerId: String, expires: Long,
    invoices: RecordFinanceInventory, amounts: Map<String, RecordFinanceAmounts>,
): Map<String, BigDecimal>? {
    val client = JSONObject(reference)
    if (invoices.records.values.any { !it.obj("economicDebtor").financeSame(client) }) return null
    val point = invoices.point
    val economic = readFinanceInventory(session, reference, ledgerId, expires, "invoice", "economic_debtor", point)
    if (economic.records.keys != invoices.records.keys ||
        economic.records.any { (id, record) -> !record.financeSame(invoices.records[id]) }) return null
    val net = amounts.mapValues { it.value.outstanding }.toMutableMap()
    for (kind in listOf("credit", "settlement")) {
        val sources = readFinanceInventory(session, reference, ledgerId, expires, kind, "economic_debtor", point)
        sources.records.forEach { (id, value) ->
            require(session.active() && SystemClock.elapsedRealtime() < expires)
            val source = clientsBody("kind" to kind, (kind + "Id") to id)
            val response = session.post("$FINANCE_NATIVE/allocations/query",
                clientsBody("source" to source, "snapshot" to JSONObject(financeSnapshot(point).toMap())))
            require(session.active() && SystemClock.elapsedRealtime() < expires)
            val capacity = response.obj("capacity")
            val compatibility = response.obj("compatibility")
            val money = value.obj(if (kind == "credit") "calculation" else "money")
            val currency = money.text("currency")
            val original = money.text(if (kind == "credit") "grossAmount" else "amount")
            require(completeFinanceCoverage(response.obj("coverage"), point) &&
                capacity.text("throughSequence") == point.text("throughSequence") &&
                capacity.obj("source").financeSame(source) && response.obj("record").obj("value").financeSame(value) &&
                compatibility.text("basis") == "immutable_economic_anchors" &&
                compatibility.obj("authority").financeSame(value.obj("authority")) &&
                compatibility.obj("economicDebtor").financeSame(client) && compatibility.text("currency") == currency &&
                capacity.obj("original").text("amount") == original)
            val available = financeAmount(capacity.obj("available"), currency)
            val allocated = financeAmount(capacity.obj("activeAllocated"), currency)
            val refunds = financeAmount(capacity.obj("recordedRefunds"), currency)
            require(financeAmount(capacity.obj("original"), currency).compareTo(available + allocated + refunds) == 0)
            net[currency] = (net[currency] ?: BigDecimal.ZERO) - available
        }
    }
    return net
}

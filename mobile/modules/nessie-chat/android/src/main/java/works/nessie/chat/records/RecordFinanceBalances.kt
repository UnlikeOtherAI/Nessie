package works.nessie.chat

import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import org.json.JSONArray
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
} catch (cancelled: CancellationException) {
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

private suspend fun loadInvoiceBalancesBatch(
    session: PageSession, invoices: Map<String, JSONObject>, fixed: JSONObject, expires: Long,
): Map<String, JSONObject> = coroutineScope {
    val ids = invoices.keys.toList()
    if (ids.isEmpty()) return@coroutineScope emptyMap()
    val snapMap = financeSnapshot(fixed)
    val snapJson = JSONObject(snapMap.toMap())
    val results = linkedMapOf<String, JSONObject>()
    var batchSupported = true
    for (chunk in ids.chunked(100)) {
        if (!batchSupported) break
        require(session.active() && SystemClock.elapsedRealtime() < expires)
        try {
            val response = session.post(
                "$FINANCE_NATIVE/invoices/balances/query",
                clientsBody("snapshot" to snapJson, "invoiceIds" to JSONArray(chunk)),
            )
            require(session.active() && SystemClock.elapsedRealtime() < expires)
            val items = response.optJSONArray("items")?.rows()
            require(items != null && items.size == chunk.size)
            chunk.zip(items).forEach { (id, item) -> results[id] = item }
        } catch (error: PageFailure) {
            if (error.code in setOf("HTTP_404", "HTTP_405", "HTTP_501")) {
                batchSupported = false
                results.clear()
            } else {
                throw error
            }
        }
    }
    if (batchSupported) return@coroutineScope results
    val limiter = Semaphore(6)
    ids.map { id ->
        async {
            limiter.withPermit {
                require(session.active() && SystemClock.elapsedRealtime() < expires)
                val read = session.get(clientsQuery("$FINANCE_NATIVE/invoices/" + segment(id) + "/balance",
                    *snapMap.toTypedArray()))
                require(session.active() && SystemClock.elapsedRealtime() < expires)
                id to read
            }
        }
    }.awaitAll().toMap()
}

private suspend fun loadSourceCapacitiesBatch(
    session: PageSession, items: List<Pair<String, String>>, point: JSONObject, expires: Long,
): Map<String, JSONObject> = coroutineScope {
    if (items.isEmpty()) return@coroutineScope emptyMap()
    val snapJson = JSONObject(financeSnapshot(point).toMap())
    val results = linkedMapOf<String, JSONObject>()
    var batchSupported = true
    for (chunk in items.chunked(100)) {
        if (!batchSupported) break
        require(session.active() && SystemClock.elapsedRealtime() < expires)
        val sources = JSONArray().apply {
            chunk.forEach { (kind, id) -> put(clientsBody("kind" to kind, (kind + "Id") to id)) }
        }
        try {
            val response = session.post(
                "$FINANCE_NATIVE/allocations/batch-query",
                clientsBody("snapshot" to snapJson, "sources" to sources),
            )
            require(session.active() && SystemClock.elapsedRealtime() < expires)
            val rows = response.optJSONArray("items")?.rows()
            require(rows != null && rows.size == chunk.size)
            chunk.zip(rows).forEach { (entry, row) -> results["${entry.first}:${entry.second}"] = row }
        } catch (error: PageFailure) {
            if (error.code in setOf("HTTP_404", "HTTP_405", "HTTP_501")) {
                batchSupported = false
                results.clear()
            } else {
                throw error
            }
        }
    }
    if (batchSupported) return@coroutineScope results
    val limiter = Semaphore(6)
    items.map { (kind, id) ->
        async {
            limiter.withPermit {
                require(session.active() && SystemClock.elapsedRealtime() < expires)
                val source = clientsBody("kind" to kind, (kind + "Id") to id)
                val response = session.post("$FINANCE_NATIVE/allocations/query",
                    clientsBody("source" to source, "snapshot" to snapJson))
                require(session.active() && SystemClock.elapsedRealtime() < expires)
                "$kind:$id" to response
            }
        }
    }.awaitAll().toMap()
}

internal suspend fun readRecordFinanceBalances(
    session: PageSession, reference: Map<String, String>?, ledgerId: String, expires: Long, canSchedule: Boolean,
): RecordFinanceSummary = coroutineScope {
    fun active() = require(session.active() && SystemClock.elapsedRealtime() < expires)
    val inventory = readFinanceInventory(session, reference, ledgerId, expires, "invoice", "reviewed_association")
    val fixed = inventory.point
    val invoices = inventory.records
    val balancesTask = async { loadInvoiceBalancesBatch(session, invoices, fixed, expires) }
    val scheduleTask = if (canSchedule) {
        async { optionalFinanceRead { fetchRecordFinanceSchedule(session, reference, fixed, expires) } }
    } else null
    val netTask = if (reference != null) {
        async { optionalFinanceRead { readFinanceNetDeductions(session, reference, ledgerId, expires, inventory) } }
    } else null

    val balanceReads = balancesTask.await()
    val amounts = mutableMapOf<String, RecordFinanceAmounts>()
    invoices.forEach { (id, invoice) ->
        active()
        val read = requireNotNull(balanceReads[id])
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
    val net = netTask?.await()?.let { deductions ->
        val combined = amounts.mapValues { it.value.outstanding }.toMutableMap()
        deductions.forEach { (currency, available) ->
            combined[currency] = (combined[currency] ?: BigDecimal.ZERO) - available
        }
        combined
    }
    val schedule = if (canSchedule) {
        val prefetched = scheduleTask?.await()
        if (prefetched != null) optionalFinanceRead {
            readRecordFinanceSchedule(session, reference, ledgerId, fixed, invoices, amounts, expires, prefetched)
        } else null
    } else null
    RecordFinanceSummary(fixed.text("knownThrough"), amounts, net, schedule)
}

private suspend fun readFinanceNetDeductions(
    session: PageSession, reference: Map<String, String>, ledgerId: String, expires: Long,
    invoices: RecordFinanceInventory,
): Map<String, BigDecimal>? = coroutineScope {
    val client = JSONObject(reference)
    if (invoices.records.values.any { !it.obj("economicDebtor").financeSame(client) }) return@coroutineScope null
    val point = invoices.point
    val economicTask = async { readFinanceInventory(session, reference, ledgerId, expires, "invoice", "economic_debtor", point) }
    val creditTask = async { readFinanceInventory(session, reference, ledgerId, expires, "credit", "economic_debtor", point) }
    val settlementTask = async { readFinanceInventory(session, reference, ledgerId, expires, "settlement", "economic_debtor", point) }
    val economic = economicTask.await()
    if (economic.records.keys != invoices.records.keys ||
        economic.records.any { (id, record) -> !record.financeSame(invoices.records[id]) }) {
        creditTask.cancel()
        settlementTask.cancel()
        return@coroutineScope null
    }
    val credits = creditTask.await()
    val settlements = settlementTask.await()
    val entries = buildList {
        credits.records.forEach { (id, value) -> add(Triple("credit", id, value)) }
        settlements.records.forEach { (id, value) -> add(Triple("settlement", id, value)) }
    }
    val capacities = loadSourceCapacitiesBatch(session, entries.map { it.first to it.second }, point, expires)
    val deductions = mutableMapOf<String, BigDecimal>()
    entries.forEach { (kind, id, value) ->
        require(session.active() && SystemClock.elapsedRealtime() < expires)
        val source = clientsBody("kind" to kind, (kind + "Id") to id)
        val response = requireNotNull(capacities["$kind:$id"])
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
        deductions[currency] = (deductions[currency] ?: BigDecimal.ZERO) + available
    }
    deductions
}

package works.nessie.chat

import android.os.SystemClock
import org.json.JSONObject
import java.math.BigDecimal

internal val recordFinanceScales = mapOf("USD" to 2, "EUR" to 2, "GBP" to 2, "CZK" to 2, "JPY" to 0, "KWD" to 3)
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

internal data class RecordFinanceSummary(val knownThrough: String, val amounts: Map<String, RecordFinanceAmounts>)

private fun completeFinanceCoverage(coverage: JSONObject, point: JSONObject) =
    coverage.obj("point").financeSame(point) && coverage.text("basis") == "native_recorded_only" &&
        coverage.text("externalBooks") == "not_assessed" &&
        listOf("principal", "associations", "payments", "credits", "refunds").all { coverage.text(it) == "complete" }

private fun financeAmount(money: JSONObject, currency: String): BigDecimal {
    val raw = money.text("amount")
    require(money.text("currency") == currency && raw.matches(Regex("""(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,3})?""")))
    val amount = raw.toBigDecimal()
    require(amount.scale() <= recordFinanceScales.getValue(currency))
    return amount
}

internal suspend fun readRecordFinanceBalances(
    session: PageSession, reference: Map<String, String>, ledgerId: String, expires: Long,
): RecordFinanceSummary {
    fun active() = require(session.active() && SystemClock.elapsedRealtime() < expires)
    val filter = clientsBody("basis" to "reviewed_association", "client" to JSONObject(reference))
    fun snapshot(point: JSONObject) = listOf("ledgerId", "throughSequence", "knownThrough", "effectiveThrough")
        .map { it to point.text(it) }
    val invoices = linkedMapOf<String, JSONObject>()
    val cursors = mutableSetOf<String>()
    var point: JSONObject? = null
    var cursor = ""
    var identity = ""
    var complete = false
    for (index in 0 until 10) {
        active()
        val body = clientsBody("snapshot" to (point?.let { JSONObject(snapshot(it).toMap()) }
            ?: clientsBody("ledgerId" to ledgerId)), "filter" to filter, "limit" to 100)
        if (cursor.isNotEmpty()) body.put("cursor", cursor)
        val response = session.post("$FINANCE_NATIVE/invoices/query", body)
        active()
        val received = response.obj("snapshot")
        val source = response.text("sourceIdentity")
        val page = response.obj("page")
        require(received.text("organizationId") == session.route.organization &&
            received.text("teamId") == session.route.team && received.text("ledgerId") == ledgerId &&
            received.text("throughSequence").matches(Regex("(?:0|[1-9][0-9]{0,29})")) &&
            parseTime(received.text("knownThrough")) != null &&
            received.text("knownThrough") == received.text("effectiveThrough") &&
            (point == null || received.financeSame(point)) && source.length == 64 &&
            (identity.isEmpty() || source == identity) && response.obj("filter").financeSame(filter) &&
            completeFinanceCoverage(response.obj("coverage"), received) &&
            page.text("throughSequence") == received.text("throughSequence"))
        identity = source
        point = received
        val rows = page.rows("documents")
        require(page.optJSONArray("documents")?.length() == rows.size && rows.size <= 100)
        rows.forEach { row ->
            val authority = row.obj("authority").obj("ledger")
            require(segment(row.id).isNotEmpty() && row.id !in invoices && row.text("kind") == "invoice" &&
                authority.text("kind") == "native" && authority.text("ledgerId") == ledgerId &&
                authority.text("organizationId") == session.route.organization &&
                authority.text("teamId") == session.route.team &&
                row.obj("association").obj("client").financeSame(JSONObject(reference)))
            invoices[row.id] = row
        }
        if (page.text("coverage") == "exhausted") {
            require(response.has("nextCursor") && response.isNull("nextCursor") && page.isNull("nextAfterId"))
            complete = true
            break
        }
        cursor = response.text("nextCursor")
        require(page.text("coverage") == "page" && rows.size == 100 && cursor.isNotEmpty() &&
            cursors.add(cursor) && page.text("nextAfterId") == rows.last().id)
    }
    require(complete)
    val fixed = requireNotNull(point)
    val amounts = mutableMapOf<String, RecordFinanceAmounts>()
    invoices.forEach { (id, invoice) ->
        active()
        val read = session.get(clientsQuery("$FINANCE_NATIVE/invoices/" + segment(id) + "/balance",
            *snapshot(fixed).toTypedArray()))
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
    return RecordFinanceSummary(fixed.text("knownThrough"), amounts)
}

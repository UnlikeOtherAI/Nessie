package works.nessie.chat

import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal data class RecordFinanceBucket(val start: Date, val end: Date, val amount: BigDecimal)
internal data class RecordFinanceSchedule(
    val currency: String, val facts: Map<String, BigDecimal>, val buckets: List<RecordFinanceBucket>,
)

private fun JSONArray?.matchesFinanceIds(expected: Set<String>): Boolean =
    this != null && length() == expected.size && (0 until length()).map { optString(it) }.toSet() == expected

private fun JSONObject.financeRows(key: String): List<JSONObject> {
    val values = requireNotNull(optJSONArray(key))
    return values.rows().also { require(it.size == values.length()) }
}

internal suspend fun fetchRecordFinanceSchedule(
    session: PageSession, reference: Map<String, String>?, point: JSONObject, expires: Long,
): JSONObject {
    require(session.active() && SystemClock.elapsedRealtime() < expires)
    val client = reference?.let { JSONObject(it) }
    val read = session.post("/api/v1/finance/native/schedule/query", clientsBody(
        "snapshot" to JSONObject(financeSnapshot(point).toMap()),
        "filter" to (client?.let { clientsBody("basis" to "reviewed_association", "client" to it) } ?: JSONObject.NULL)))
    require(session.active() && SystemClock.elapsedRealtime() < expires)
    return read
}

internal suspend fun readRecordFinanceSchedule(
    session: PageSession, reference: Map<String, String>?, ledgerId: String,
    point: JSONObject, invoices: Map<String, JSONObject>, amounts: Map<String, RecordFinanceAmounts>, expires: Long,
    prefetched: JSONObject? = null,
): List<RecordFinanceSchedule> {
    val client = reference?.let { JSONObject(it) }
    val read = prefetched ?: fetchRecordFinanceSchedule(session, reference, point, expires)
    val coverage = read.obj("coverage")
    val output = read.obj("output")
    val reconciliation = output.obj("reconciliation")
    val population = output.obj("population")
    val sources = output.financeRows("sources")
    val contributions = output.financeRows("contributions")
    val sourceIds = sources.map { it.text("sourceId") }.toSet()
    val ids = invoices.keys
    require(completeFinanceCoverage(coverage, point) && output.text("organizationId") == session.route.organization &&
        output.text("teamId") == session.route.team && output.text("target") == "contractual_receivables" &&
        output.has("scenario") && output.isNull("scenario") && output.text("scheduleAsOfInstant") == point.text("knownThrough") &&
        output.text("state") in setOf("complete", "complete_zero") && output.text("freshness") == "complete" &&
        reconciliation.text("state") == "exact" && population.text("coverage") == "complete" &&
        population.has("clientFilter") &&
        (if (client == null) population.isNull("clientFilter") else population.obj("clientFilter").financeSame(client)) && population.optJSONArray("documentIds").matchesFinanceIds(ids) &&
        sources.size == sourceIds.size && population.optJSONArray("sourceIds").matchesFinanceIds(sourceIds) &&
        contributions.size == ids.size && contributions.map { it.obj("document").text("documentId") }.toSet() == ids)
    val prefix = read.obj("disputePrefix")
    val prefixCoverage = prefix.obj("coverage")
    if (sources.isNotEmpty()) {
        val disputes = prefix.financeRows("invoices")
        require(coverage.text("disputes") == "complete" && prefix.optJSONArray("invoiceIds").matchesFinanceIds(ids) &&
            point.keys().asSequence().all { prefixCoverage.opt(it) == point.opt(it) } &&
            prefixCoverage.text("state") == "complete" && prefixCoverage.text("scope") == "recorded_native_only" &&
            prefixCoverage.text("protocol") == "native-disputes-v1" &&
            prefixCoverage.text("origin") == "native_ledger_genesis" && prefixCoverage.text("commitment").length == 64 &&
            disputes.size == ids.size && disputes.map { it.text("invoiceId") }.toSet() == ids)
        disputes.forEach { dispute ->
            val invoice = invoices.getValue(dispute.text("invoiceId"))
            require(dispute.text("invoiceEvidenceHash") == invoice.text("evidenceHash") &&
                dispute.obj("disputedGross").text("currency") == invoice.obj("calculation").text("currency"))
        }
    } else require(ids.isEmpty())
    sources.forEach { source ->
        val sourceId = source.text("sourceId")
        val components = source.obj("components")
        val commitment = prefixCoverage.text("commitment")
        val events = contributions.map { it.obj("document") }.filter { it.text("sourceId") == sourceId }
            .map { "native-dispute-prefix:$commitment:" + it.text("documentId") }.toSet()
        require(financeLedgerMatches(session, source.obj("authority").obj("ledger"), ledgerId) &&
            source.text("originCommittedSequence") == point.text("throughSequence") &&
            listOf("principal", "payment", "credit", "dispute", "association").all {
                val component = components.obj(it)
                component.text("state") == "complete" && component.text("knownThrough") == point.text("knownThrough") &&
                    component.text("effectiveThrough") == point.text("effectiveThrough") &&
                    component.text("committedSequence") == point.text("throughSequence")
            } && components.obj("dispute").optJSONArray("eventIds").matchesFinanceIds(events))
    }
    contributions.forEach { entry ->
        val document = entry.obj("document")
        val id = document.text("documentId")
        val invoice = invoices.getValue(id)
        require(sources.any { it.text("sourceId") == document.text("sourceId") && it.opt("generation") == document.opt("generation") } &&
            financeLedgerMatches(session, document.obj("authority").obj("ledger"), ledgerId) &&
            document.text("sourceDocumentId") == id && document.text("canonicalDocumentId") == id &&
            entry.text("currency") == invoice.obj("calculation").text("currency") &&
            entry.text("sourceDocumentVersion") == invoice.text("evidenceHash"))
    }
    val rows = reconciliation.financeRows("currencies")
    val buckets = output.financeRows("buckets")
    require(rows.size == amounts.size && rows.map { it.text("currency") }.toSet() == amounts.keys)
    val day = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply {
        timeZone = TimeZone.getTimeZone("UTC")
        isLenient = false
    }
    return rows.map { row ->
        val currency = row.text("currency")
        val outstanding = amounts.getValue(currency).outstanding
        val values = row.financeRows("buckets")
        require(financeAmount(row.obj("outstanding"), currency).compareTo(outstanding) == 0 &&
            values.size == buckets.size && row.optBoolean("reconciles") &&
            financeAmount(row.obj("unresolved"), currency).signum() == 0)
        val facts = listOf("overdue", "disputed", "unplaced", "datedOutside").associateWith {
            financeAmount(row.obj(it), currency)
        }
        val dated = buckets.zip(values).map { (bucket, value) ->
            val start = requireNotNull(day.parse(bucket.text("start")))
            val end = requireNotNull(day.parse(bucket.text("end")))
            require(bucket.id == value.text("bucketId") && end.after(start))
            RecordFinanceBucket(start, Date(end.time - 86_400_000), financeAmount(value.obj("amount"), currency))
        }
        require((facts.values.fold(BigDecimal.ZERO) { total, amount -> total + amount } +
            dated.fold(BigDecimal.ZERO) { total, row -> total + row.amount }).compareTo(outstanding) == 0)
        RecordFinanceSchedule(currency, facts, dated)
    }
}

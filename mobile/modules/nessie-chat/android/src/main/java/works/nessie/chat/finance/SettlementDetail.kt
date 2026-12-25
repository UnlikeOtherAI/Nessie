package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Date

@Composable
internal fun SettlementDetail(source: PaymentSource, journal: PaymentJournal, current: () -> Boolean) {
    val session = source.book.session
    val locale = session.copy.locale
    if (source.credit == null) {
        FinanceRead(session, rememberActions(), { source.book.receipt(source.id) }, failureKey = ::settlementFailure) { value, valid ->
            NessieSection(title = session.payment("receiptTitle")) {
                NessieValueRow(session.payment("fields.payer"), value.obj("payer").text("description"))
                NessieValueRow(session.payment("received"), financeDay(value.text("receivedDate"), locale))
                NessieValueRow(session.payment("recordedCash"), financeAmount(value.obj("money"), locale))
                NessieValueRow(session.payment("fields.evidence"), value.obj("evidence").text("reference"))
                NessieNotice(session.payment("debtorMeaning"))
                SettlementDebtor(source.book, value) { current() && valid() }
            }
        }
    }
    val actions = rememberActions()
    FinanceRead(session, actions, { source.capacity() }, failureKey = ::settlementFailure) { data, valid ->
        val active = { current() && valid() }
        if (source.credit != null) NessieSection(title = session.payment("creditSource")) {
            SettlementDebtor(source.book, data.draftAt("record.value"), active)
        }
        PaymentCapacity(session, data)
        if (source.book.admitted.isEmpty()) NessiePageMargin { NessieNotice(session.payment("states.effectsUnavailable")) }
        NessiePageMargin { NessieButton(session.payment("refresh"), { if (active()) actions.refresh() }) }
        PaymentDestination(source, data, journal, active)
        PaymentAction(PaymentOrder(source.book, PaymentOperation.Refund, source, data), journal, active)
        PaymentActivity(source, data, journal, active)
        PaymentHistory(source, active)
    }
}

@Composable
private fun PaymentCapacity(session: PageSession, data: JSONObject, historical: Boolean = false) {
    val capacity = data.obj("capacity")
    val point = data.draftAt("coverage.point")
    NessieSection(title = session.payment(if (historical) "historicalCapacity" else "currentCapacity")) {
        NessieNotice(session.payment(if (capacity.obj("source").text("kind") == "credit") "creditMeaning" else "cashMeaning"))
        for (field in listOf("original", "activeAllocated", "recordedRefunds", "available")) {
            NessieValueRow(session.payment("capacity.$field"), financeAmount(capacity.obj(field), session.copy.locale))
        }
        NessieValueRow(session.payment("knownBy"), point.text("knownThrough"))
        NessieValueRow(session.payment("effectiveBy"), point.text("effectiveThrough"))
        NessieNotice(session.payment("coverage"))
    }
}

@Composable
private fun PaymentRows(rows: List<JSONObject>, title: String, empty: String, note: String? = null, content: @Composable (JSONObject) -> Unit) {
    var page by remember { mutableIntStateOf(1) }
    val last = maxOf(1, (rows.size + 24) / 25)
    val active = minOf(page, last)
    NessieSection(title = title) {
        if (note != null) NessieNotice(note)
        if (rows.isEmpty()) NessieEmptyState(empty)
        for (row in rows.drop((active - 1) * 25).take(25)) key(row.obj("value").id) { content(row) }
    }
    if (last > 1) NessiePageMargin {
        NessiePager(active, active < last, { page = maxOf(1, active - 1) }, { page = minOf(active + 1, last) })
    }
}

@Composable
private fun PaymentActivity(source: PaymentSource, data: JSONObject, journal: PaymentJournal, current: () -> Boolean) {
    val session = source.book.session
    val locale = session.copy.locale
    PaymentRows(data.rows("allocations"), session.payment("allocations"), session.payment("noAllocations")) { row ->
        val value = row.obj("value")
        val reversed = row.draftAt("reversal.value").text("effectiveDate")
        val state = if (reversed.isEmpty()) session.payment("activeAllocation")
            else session.payment("reversedOn", "date" to financeDay(reversed, locale))
        NessieValueRow(session.payment("fields.amount"), financeAmount(value.obj("money"), locale))
        NessieValueRow(session.payment("effectiveDate"), financeDay(value.text("effectiveDate"), locale))
        NessieValueRow(session.payment("status"), state)
        if (reversed.isEmpty()) {
            PaymentAction(PaymentOrder(source.book, PaymentOperation.Reverse, source, data, allocation = value), journal, current)
        }
        if (source.book.books.allows("invoice")) NessieButton(session.payment("viewInvoice"), {
            if (current()) session.open(source.book.books.entities.path("/finance/live/invoices/" + value.text("invoiceId")))
        })
    }
    PaymentRows(data.rows("refunds"), session.payment("refunds"), session.payment("noRefunds"), session.payment("refundMeaning")) { row ->
        val value = row.obj("value")
        NessieValueRow(session.payment("refundDate"), financeDay(value.text("refundedDate"), locale))
        NessieValueRow(session.payment("fields.amount"), financeAmount(value.obj("money"), locale))
        NessieValueRow(session.payment("fields.evidence"), value.obj("evidence").text("reference"))
    }
}

@Composable
private fun PaymentHistory(source: PaymentSource, current: () -> Boolean) {
    val session = source.book.session
    val now = remember { LocalDateTime.now(ZoneOffset.UTC).withSecond(0).withNano(0) }
    var known by remember { mutableStateOf(now) }
    var effective by remember { mutableStateOf(now) }
    var request by remember { mutableStateOf<Map<String, String>?>(null) }
    val actions = rememberActions()
    NessieSection(title = session.payment("history")) {
        NessieNotice(session.payment("historyHint"))
        HistoryDate(session, "knownByUtc", known) { known = it }
        HistoryDate(session, "effectiveByUtc", effective) { effective = it }
        NessieButton(session.payment("readHistory"), {
            if (current()) {
                val format = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm':00.000Z'", java.util.Locale.ROOT)
                request = mapOf("knownThrough" to known.format(format), "effectiveThrough" to effective.format(format))
                actions.refresh()
            }
        })
    }
    val bounds = request ?: return
    FinanceRead(session, actions, { source.capacity(bounds) },
        failureKey = { "financeNativeSettlements.states.historical" }) { data, _ ->
        PaymentCapacity(session, data, historical = true)
    }
}

/** Use a fixed date for the time picker so local daylight-saving jumps cannot skip an hour in UTC. */
@Composable
private fun HistoryDate(session: PageSession, field: String, date: LocalDateTime, change: (LocalDateTime) -> Unit) {
    val label = session.payment(field)
    FinanceDayInput(session, label, date.toLocalDate().toString(), { change(LocalDate.parse(it).atTime(date.toLocalTime())) })
    val zone = ZoneId.systemDefault()
    val time = LocalDate.of(2001, 2, 1).atTime(date.toLocalTime()).atZone(zone).toInstant()
    LocalDateTimeRow(session.copy, label, Date.from(time), {
        change(date.toLocalDate().atTime(it.toInstant().atZone(zone).toLocalTime()))
    }, mode = NessieDateMode.Time)
}

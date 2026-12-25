package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PaymentDestination(source: PaymentSource, data: JSONObject, journal: PaymentJournal, current: () -> Boolean) {
    val action = PaymentOperation.Allocate
    val book = source.book
    if (!book.allows(action.action) || !book.books.allows("invoice")) return
    val session = book.session
    var selection by remember { mutableStateOf<JSONObject?>(null) }
    val snapshot = selection
    if (journal.available && snapshot != null && snapshot.obj("capacity").financeSame(data.obj("capacity"))) {
        PaymentInvoices(source, snapshot, journal, current)
        NessiePageMargin { NessieButton(session.draftText("cancel"), { selection = null }, enabled = !journal.busy) }
    } else NessiePageMargin {
        NessieButton(session.payment("actions." + action.action), { if (current()) selection = data }, enabled = journal.available)
    }
}

@Composable
private fun PaymentInvoices(source: PaymentSource, data: JSONObject, journal: PaymentJournal, current: () -> Boolean) {
    val book = source.book
    val session = book.session
    val anchor = data.obj("compatibility")
    val point = data.draftAt("coverage.point")
    var trail by remember { mutableStateOf(listOf<String>()) }
    var invoice by remember { mutableStateOf("") }
    key(trail) {
        val read = remember {
            val fields = issuedBounds(point) + ("client" to anchor.obj("economicDebtor").toString())
            val address = Uri.parse(clientsQuery("/finance/live/invoices", fields)).buildUpon()
            if (trail.isNotEmpty()) {
                address.appendQueryParameter("page", trail.size.toString()).appendQueryParameter("cursor", trail.last())
                for (cursor in trail.dropLast(1)) address.appendQueryParameter("trail", cursor)
            }
            IssuedRead(session, book.books, IssuedAddress(session, address.build()))
        }
        FinanceRead(session, rememberActions(), {
            read.inventory(25, economicDebtor = true).also { require(point.financeSame(it.obj("snapshot"))) }
        }, failureKey = ::settlementFailure) { page, valid ->
            val active = { current() && valid() }
            val rows = page.obj("page").rows("documents").filter {
                it.obj("calculation").text("currency") == anchor.text("currency") &&
                    it.draftAt("authority.issuer").text("issuerId") == anchor.draftAt("authority.issuer").text("issuerId")
            }
            NessieSection(title = session.payment("chooseInvoice")) {
                NessieNotice(session.payment("allocationChoice"))
                if (rows.isEmpty()) NessieEmptyState(session.payment("noInvoices"))
                for (row in rows) NessieListRow(row.text("number"), subtitle = session.issuedSubtitle(row),
                    accessory = NessieRowAccessory.Chevron, onClick = { if (active()) invoice = row.id })
            }
            val next = page.text("nextCursor")
            if (trail.isNotEmpty() || next.isNotEmpty()) NessiePageMargin {
                NessiePager(trail.size + 1, next.isNotEmpty() && trail.size < 10000, {
                    if (active()) { invoice = ""; trail = trail.dropLast(1) }
                }, { if (active() && next.isNotEmpty()) { invoice = ""; trail = trail + next } })
            }
            val row = rows.firstOrNull { it.id == invoice }
            if (row != null) key(row.id) {
                FinanceRead(session, rememberActions(), { read.amounts(row, point) }, failureKey = ::settlementFailure) { balance, live ->
                    NessieSection(title = row.text("number")) {
                        NessieValueRow(session.payment("due"), financeAmount(balance.obj("outstanding"), session.copy.locale))
                    }
                    val order = PaymentOrder(book, PaymentOperation.Allocate, source, data, row, balance)
                    PaymentForm(order, journal) { active() && live() }
                }
            }
        }
    }
}

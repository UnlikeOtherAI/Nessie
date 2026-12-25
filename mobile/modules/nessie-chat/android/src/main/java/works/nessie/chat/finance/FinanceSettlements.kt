package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.payment(key: String, vararg fields: Pair<String, Any?>) =
    finance("financeNativeSettlements.$key", *fields)

internal fun settlementFailure(error: Exception): String {
    val status = (error as? PageFailure)?.code
    return "financeNativeSettlements.states." + if (status in setOf("HTTP_401", "HTTP_403")) "authority" else "unavailable"
}

@Composable
internal fun FinanceSettlements(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    val route = remember(session.uri) { runCatching { SettlementAddress(session) }.getOrNull() }
    FinanceScreen(session, session.payment(if (route?.id == null) "title" else "receiptTitle"), actions) {
        if (route == null) {
            NessieNotice(session.docText("states.invalidRoute"))
            return@FinanceScreen
        }
        FinanceRead(session, actions, { session.financeBooks() }, failureKey = ::settlementFailure) { books, current ->
            when {
                !books.allows("settlement") -> NessieNotice(session.payment(if (books.failed) "states.unavailable" else "states.authority"))
                books.ledger == null -> InvoiceSetupLink(session, books, current)
                else -> SettlementWorkspace(session, sessionId, books, current) { book, valid, journal ->
                    if (route.id == null) SettlementInventory(book, route, journal, valid)
                    else SettlementDetail(PaymentSource(book, route.id), journal, valid)
                }
            }
        }
    }
}

@Composable
internal fun SettlementWorkspace(
    session: PageSession, sessionId: String, books: FinanceBooks, current: () -> Boolean,
    content: @Composable (SettlementBook, () -> Boolean, PaymentJournal) -> Unit,
) {
    key(books.ledger) {
        FinanceRead(session, rememberActions(), { SettlementBook.read(session, sessionId, books) },
            failureKey = ::settlementFailure) { book, valid ->
            val active = { current() && valid() }
            key(book.stamp) { PaymentDesk(book, active) { journal -> content(book, active, journal) } }
        }
    }
}

@Composable
private fun SettlementInventory(book: SettlementBook, route: SettlementAddress, journal: PaymentJournal, current: () -> Boolean) {
    val session = book.session
    val client = session.uri.getQueryParameter("client")
    val actions = rememberActions()
    var choosing by remember { mutableStateOf(false) }
    fun open(filter: String?, trail: List<String> = emptyList(), point: Map<String, String> = emptyMap()) {
        if (current() && trail.size <= 256) session.open(book.books.entities.path(settlementAddress(filter, trail, point)))
    }
    if (choosing) {
        NessiePageMargin { NessieButton(session.draftText("cancel"), { choosing = false }) }
        CustomerDirectory(session, rememberActions()) { row -> open(JSONObject(row.link.reference).toString()) }
        return
    }
    var showing by remember { mutableStateOf(false) }
    NessieSection {
        if (route.client != null) {
            DraftCustomer(session, route.client) { row, _ ->
                NessieValueRow(session.docText("filters.economic_debtor"), row.name)
            }
        }
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }) {
            NessieNotice(session.payment(if (book.admitted.isEmpty()) "readOnlyIntro" else "inventoryIntro"))
            if (route.client != null) {
                NessieNotice(session.payment("filtered"))
                NessieButton(session.finance("operations.audit.clearFilters"), { open(null) })
            }
            NessieButton(session.customer("chooseAgain"), { if (current()) choosing = true })
        }
    }
    if (book.admitted.isEmpty()) NessiePageMargin { NessieNotice(session.payment("states.effectsUnavailable")) }
    PaymentAction(PaymentOrder(book, PaymentOperation.Record), journal, current)
    FinanceRead(session, actions, { book.inventory(route) }, failureKey = ::settlementFailure) { data, valid ->
        val active = { current() && valid() }
        NessiePageMargin {
            NessieButton(session.payment("refresh"), {
                if (active()) {
                    if (route.bounds.isEmpty()) actions.refresh() else open(client)
                }
            })
        }
        PaymentProposals(book, route, active) {
            if (route.bounds.isEmpty()) actions.refresh() else open(client)
        }
        val rows = data.rows("settlements")
        NessieSection(title = session.payment("title")) {
            if (rows.isEmpty()) NessieEmptyState(session.payment("empty"))
            for (row in rows) {
                val value = row.obj("value")
                val title = value.obj("evidence").text("reference") + " · " + financeAmount(value.obj("money"), session.copy.locale)
                val detail = financeDay(value.text("receivedDate"), session.copy.locale) + " · " + value.obj("payer").text("description")
                NessieListRow(title, subtitle = detail, accessory = NessieRowAccessory.Chevron, onClick = {
                    if (active()) session.open(book.books.entities.path(SETTLEMENT_ROOT + "/" + value.id))
                })
                SettlementDebtor(book, value, active)
            }
            NessieNotice(session.payment(if (data.text("pageCoverage") == "page") "pageCoverage" else "coverage"))
        }
        val trail = route.trail
        val point = issuedBounds(data.obj("snapshot"))
        val next = data.text("nextCursor")
        if (trail.isNotEmpty() || next.isNotEmpty()) NessiePageMargin {
            NessiePager(trail.size + 1, next.isNotEmpty() && trail.size < 256, {
                if (valid()) open(client, trail.dropLast(1), point)
            }, { if (valid() && next.isNotEmpty()) open(client, trail + next, point) })
        }
    }
}

@Composable
internal fun SettlementDebtor(book: SettlementBook, value: JSONObject, current: () -> Boolean) {
    val session = book.session
    val link = session.clientFilter(value.obj("economicDebtor").toString())
    NessieListRow(session.payment("openDebtor"), subtitle = link.reference["nativeRecordId"],
        accessory = NessieRowAccessory.Chevron, onClick = {
            if (current()) session.open(book.books.entities.path(link.financePath))
        })
}

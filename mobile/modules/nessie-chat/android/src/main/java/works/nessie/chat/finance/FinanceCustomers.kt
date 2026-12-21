package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.customer(key: String) = finance("live." + key)

@Composable
internal fun FinanceCustomers(session: PageSession) {
    val actions = rememberActions()
    val role = session.uri.getQueryParameter("role") ?: "business"
    val entity = session.uri.getQueryParameter("entityId")
    val target = remember(session.route.address) { CustomerLink.detail(session) }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var cursors by remember { mutableStateOf(emptyList<String>()) }
    var fence by remember { mutableStateOf<JSONObject?>(null) }
    fun withEntity(path: String) = clientsQuery(path, mapOf("entityId" to entity))
    fun reset(value: String) {
        search = value
        query = value.trim()
        cursors = emptyList()
        fence = null
        actions.refresh()
    }
    val title = session.customer(if (target == null) "chooseClient" else "clientFinance")
    FinanceScreen(session, title, actions) {
        if (target == null) {
            NessieTabStrip(role, { session.open(clientsQuery(CUSTOMER_ROOT, mapOf("role" to it, "entityId" to entity))) },
                listOf("business", "person").map { NessieTab(it, session.customer("roles." + it)) })
            NessieSection {
                NessieNotice(session.customer("searchHint"))
                NessieTextField(search, { search = it }, session.customer("searchClients"))
                NessieButton(session.cashText("search"), { reset(search) }, enabled = search.length <= 200)
                if (query.isNotEmpty() || role != "business") {
                    NessieButton(session.finance("operations.audit.clearFilters"), {
                        reset("")
                        if (role != "business") session.open(withEntity(CUSTOMER_ROOT))
                    })
                }
            }
        }
        key(role, query, cursors) {
            val request = CustomerRead(session, target, role, query, cursors.lastOrNull(), fence)
            FinanceRead(session, actions, request::load, retireOnRenewal = true) { result, current ->
                fun open(path: String) { if (current()) session.open(path) }
                fun name(row: CustomerRow) = row.name.ifEmpty { session.customer("unnamedClient") }
                if (result.state.isNotEmpty()) {
                    NessieSection {
                        NessieNotice(session.customer("states." + result.state), tone = NessieTone.Warning)
                        if (result.state in listOf("not_found", "invalid_route", "binding_changed")) {
                            NessieButton(session.customer("chooseAgain"), { open(withEntity(CUSTOMER_ROOT)) })
                        } else NessieButton(session.summaryText("retry"), {
                            if (result.state in listOf("source_changed", "invalid_cursor")) reset("") else actions.refresh()
                        })
                        if (result.configure) {
                            NessieButton(session.customer("openSettings"), { open("/comms/crm-settings") })
                        }
                    }
                } else if (target == null) {
                    if (result.rows.isEmpty()) NessieEmptyState(session.customer(if (query.isEmpty()) "empty" else "searchEmpty"))
                    else NessieSection(title = session.customer("roles." + role)) {
                        for (row in result.rows) {
                            val facts = row.fields.map { it.second } + (session.customer("nativeId") + " · " + row.link.id)
                            NessieListRow(name(row), subtitle = facts.joinToString(" · "),
                                accessory = NessieRowAccessory.Chevron, onClick = { open(withEntity(row.link.financePath)) })
                        }
                    }
                    NessiePageMargin {
                        NessiePager(cursors.size + 1, result.cursor.isNotEmpty(), {
                            if (current()) cursors = cursors.dropLast(1)
                        }, {
                            if (current() && result.cursor.isNotEmpty()) {
                                fence = result.source
                                cursors = cursors + result.cursor
                            }
                        })
                    }
                } else {
                    val row = result.rows.single()
                    NessieSection(title = name(row)) {
                        for ((label, value) in row.fields) NessieValueRow(label, value)
                        FinanceLink(session.customer("openClient"), row.link.crm, ::open)
                    }
                }
            }
        }
        if (target != null && target.reference["teamId"] == session.route.team) CustomerDocuments(session, target, actions)
    }
}

@Composable
private fun CustomerDocuments(session: PageSession, target: CustomerLink, actions: PageActions) {
    FinanceRead(session, actions, { session.financeBooks() }) { books, valid ->
        fun open(path: String) { if (valid()) session.open(books.entities.path(path)) }
        NessieSection(title = session.summaryText("records")) {
            if (books.drafts != null) FinanceLink(session.finance("drafts.clientDrafts"), target.drafts, ::open)
            for (kind in listOf("invoice", "credit", "settlement")) {
                if (books.allows(kind)) FinanceLink(session.summaryText(kind + "s"), target.inventory(kind), ::open)
            }
            when {
                books.failed -> NessieErrorState(session.summaryText("state.unavailable"), onRetry = actions::refresh)
                books.context?.rows("admittedActions").isNullOrEmpty() || (books.ledger != null && !books.canSummarize) -> {
                    NessieNotice(session.summaryText("state.denied"))
                    NessieButton(session.finance("access.title"), { if (valid()) session.open("/admin/finance?section=access") })
                }
                books.ledger == null -> NessieNotice(session.summaryText("state.noLedger"))
            }
        }
        if (books.canSummarize) key(books.ledger, books.context?.optJSONArray("admittedActions").toString()) {
            FinanceRead(session, rememberActions(), {
                readRecordFinanceBalances(session, target.reference, requireNotNull(books.ledger),
                    SystemClock.elapsedRealtime() + 30_000L, books.allows("forecast") && books.allows("issuer"))
            }) { value, _ -> RecordFinanceBalances(session, value) }
        }
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

internal fun PageSession.preparation(key: String, vararg fields: Pair<String, Any?>) = commercial("preparation.$key", *fields)

@Composable
internal fun FinancePreparations(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    val address = remember(session.uri) { runCatching { PreparationAddress(session.uri) }.getOrNull() }
    FinanceScreen(session, session.preparation("inventory"), actions) {
        if (address == null) {
            NessieNotice(session.summaryText("state.invalid"))
            return@FinanceScreen
        }
        FinanceRead(session, actions, { session.financeBooks() }) { books, current ->
            val ledger = books.ledger
            if (!books.allows(address.kind)) {
                NessieNotice(session.summaryText(if (books.failed) "state.unavailable" else "state.denied"))
                return@FinanceRead
            }
            if (address.tab) {
                InvoiceStages(session, books.entities, "prepared", current)
                if (books.drafts?.obj("actions")?.optBoolean("create") == true) {
                    NewFinanceDraft(session, sessionId, books, current)
                }
            }
            key(ledger) {
                when {
                    ledger == null -> InvoiceSetupLink(session, books, current)
                    address.id != null -> {
                        val reload = rememberActions()
                        FinanceRead(session, reload, { NumberedDocument.read(session, ledger, address.kind, address.id) }) { document, valid ->
                            key(document.state.text("legalSequence")) {
                                PreparationDetail(session, books, document, { current() && valid() }, reload::refresh)
                            }
                        }
                    }
                    else -> PreparationInventory(session, books, address, current)
                }
            }
        }
    }
}

@Composable
internal fun InvoiceSetupLink(session: PageSession, books: FinanceBooks, current: () -> Boolean) {
    NessieSection {
        NessieNotice(session.summaryText("state.noLedger"))
        if (books.allows("issuer", "admin")) {
            NessieButton(session.summaryText("issuer"), {
                if (current()) session.open(books.entities.path("/admin/finance?section=issuer"))
            })
        }
    }
}

@Composable
private fun PreparationInventory(session: PageSession, books: FinanceBooks, address: PreparationAddress, current: () -> Boolean) {
    val origin = address.origin
    val invoice = address.kind == "invoice"
    if (origin != null) NessieSection {
        val label = if (invoice) session.draftText("title") else session.summaryText("invoices")
        val path = if (invoice) DRAFT_ROOT else "/finance/live/invoices"
        var showing by remember { mutableStateOf(false) }
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }, detail = label) {
            NessieListRow(label, subtitle = origin, accessory = NessieRowAccessory.Chevron, onClick = {
                if (current()) session.open(books.entities.path("$path/$origin"))
            })
            NessieButton(session.finance("operations.audit.clearFilters"), {
                if (current()) session.open(books.entities.path(address.inventory))
            })
        }
    }
    val paging = address.paging
    FinanceRead(session, rememberActions(), {
        val query = mapOf("ledgerId" to books.ledger, "kind" to address.kind, "limit" to "25",
            "cursor" to paging.cursor, "state" to if (address.tab) "prepared" else null, address.field to origin)
        val page = session.get(clientsQuery("$FINANCE_API/native/preparations", query))
        val rows = page.rows("preparations")
        require(session.active() && rows.size == page.getJSONArray("preparations").length() && rows.size <= 25 &&
            rows.map { it.text("documentId") }.distinct().size == rows.size && rows.all {
                financeId(it.text("documentId")) && it.text("number").isNotEmpty() &&
                    (it.text("state") == "prepared" || (!address.tab && it.text("state") == "issued"))
            } && (page.isNull("nextCursor") || (DocumentCursor.valid(page.text("nextCursor")) &&
                page.text("nextCursor") !in paging.stack)))
        page
    }) { page, valid ->
        val rows = page.rows("preparations")
        if (rows.isEmpty()) NessieEmptyState(session.preparation("empty"))
        else NessieSection(title = session.preparation("inventory")) {
            for (row in rows) {
                val subtitle = session.preparation("states." + row.text("state"))
                NessieListRow(row.text("number"), subtitle = subtitle, accessory = NessieRowAccessory.Chevron, onClick = {
                    if (valid() && current()) session.open(books.entities.path(address.root + "/" + row.text("documentId")))
                })
            }
        }
        val next = page.text("nextCursor")
        fun go(token: String?) {
            val base = address.inventory + if (origin == null) "" else (if (address.tab) "&" else "?") + address.field + "=" + origin
            if (valid() && current()) session.open(books.entities.path(paging.address(base, token)))
        }
        if (next.isNotEmpty() || paging.stack.isNotEmpty()) NessiePageMargin {
            NessiePager(paging.stack.size + 1, next.isNotEmpty(), { go(null) }, { if (next.isNotEmpty()) go(next) })
        }
    }
}

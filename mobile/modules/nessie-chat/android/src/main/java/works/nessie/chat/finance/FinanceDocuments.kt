package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal fun issuedFailure(error: Exception): String {
    val failure = error as? PageFailure
    val code = failure?.detail?.text("code")
    return "financeNativeDocuments.states." + when {
        failure?.code in setOf("HTTP_401", "HTTP_403") -> "denied"
        failure?.code == "HTTP_404" -> "notFound"
        code == "FINANCE_NATIVE_READ_LIMIT_EXCEEDED" -> "limit"
        code == "FINANCE_NATIVE_READ_INVALID_HISTORY" || error is IllegalArgumentException -> "history"
        code in setOf("FINANCE_NATIVE_READ_INVALID_REQUEST", "FINANCE_NATIVE_READ_INVALID_CURSOR",
            "FINANCE_NATIVE_READ_INVALID_BOUNDARY") -> "invalidRoute"
        else -> "unavailable"
    }
}

internal fun PageSession.docText(key: String, vararg fields: Pair<String, Any?>) =
    finance("financeNativeDocuments.$key", *fields)

@Composable
internal fun FinanceDocuments(session: PageSession, sessionId: String) {
    val actions = rememberActions()
    val route = remember(session.uri) { runCatching { IssuedAddress(session) }.getOrNull() }
    val kind = route?.kind ?: "invoice"
    FinanceScreen(session, session.docText(kind + if (route?.id == null) ".inventory" else ".detail"), actions) {
        if (route == null) {
            NessieNotice(session.docText("states.invalidRoute"))
            return@FinanceScreen
        }
        FinanceRead(session, actions, { session.financeBooks() }) { books, current ->
            if (!books.allows(kind)) {
                NessieNotice(session.docText(if (books.failed) "states.unavailable" else "states.denied"))
                return@FinanceRead
            }
            key(books.ledger) {
                if (route.id == null && kind == "invoice") {
                    InvoiceStages(session, books.entities, "issued", current)
                    if (books.drafts?.obj("actions")?.optBoolean("create") == true) {
                        NewFinanceDraft(session, sessionId, books, current, route.client)
                    }
                }
                if (books.ledger == null) InvoiceSetupLink(session, books, current)
                else {
                    val read = IssuedRead(session, books, route)
                    if (route.id == null) IssuedInventory(read, current)
                    else {
                        val reload = rememberActions()
                        FinanceRead(session, reload, { read.detail(route.id) }, failureKey = ::issuedFailure) { data, valid ->
                            IssuedDetail(read, sessionId, data, { current() && valid() }, reload::refresh)
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun DocumentCoverage(session: PageSession, point: JSONObject) {
    val format = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withLocale(session.copy.locale)
        .withZone(ZoneOffset.UTC)
    fun time(key: String) = format.format(Instant.parse(point.text(key)))
    NessieNotice(session.docText("coverage.recorded"))
    NessieNotice(session.docText("coverage.point", "known" to time("knownThrough"), "effective" to time("effectiveThrough")))
}

internal fun issuedBounds(point: JSONObject) = boundaryKeys.associateWith { point.text(it) }

internal fun PageSession.issuedSubtitle(value: JSONObject): String {
    val name = value.draftAt("content.billTo.commercial.legalName").text("value").ifEmpty { docText("missingName") }
    val calc = value.obj("calculation")
    val gross = financeAmount(calc, copy.locale, calc.text("grossAmount"))
    return listOf(name, financeDay(value.text("issueDate"), copy.locale), gross).joinToString(" · ")
}

@Composable
private fun IssuedInventory(read: IssuedRead, current: () -> Boolean) {
    val session = read.session
    val books = read.books
    val route = read.route
    val prefs = LocalContext.current.getSharedPreferences("finance-pages", 0)
    val preference = "finance-native-documents-" + route.kind
    val size = route.size ?: remember { prefs.getInt(preference, 25).takeIf { it in documentSizes } ?: 25 }
    val client = session.uri.getQueryParameter("client")
    fun base(value: String?, limit: Int) = clientsQuery(route.root, route.bounds +
        mapOf("client" to value, "limit" to limit.toString()))
    fun open(value: String?, limit: Int) {
        if (current()) session.open(books.entities.path(base(value, limit)))
    }
    var choosing by remember { mutableStateOf(false) }
    var showing by remember { mutableStateOf(false) }
    if (choosing) {
        NessiePageMargin { NessieButton(session.draftText("cancel"), { choosing = false }) }
        CustomerDirectory(session, rememberActions()) { row -> open(JSONObject(row.link.reference).toString(), size) }
        return
    }
    if (route.kind == "credit" && route.client == null) NessiePageMargin {
        NessieButton(session.preparation("inventory"), {
            if (current()) session.open(books.entities.path(route.root + "/preparations"))
        })
    }
    NessieSection {
        if (route.client != null) {
            DraftCustomer(session, route.client) { row, _ ->
                NessieValueRow(session.docText("filters.reviewed_association"), row.name)
            }
        }
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }) {
            if (route.client != null) {
                NessieButton(session.docText("filters.clear"), { open(null, size) })
            } else NessieNotice(session.docText("filters.all"))
            NessieButton(session.customer("chooseAgain"), { if (current()) choosing = true })
            val label = session.finance("common.pagination.itemsPerPage")
            NessieFormField(label) {
                NessieSelect(label, size.toString(), {
                    if (current() && it.toInt() != size) {
                        prefs.edit().putInt(preference, it.toInt()).apply()
                        open(client, it.toInt())
                    }
                }, documentSizes.map { NessieOption(it.toString(), it.toString()) })
            }
        }
    }
    FinanceRead(session, rememberActions(), { read.inventory(size) }, failureKey = ::issuedFailure) { data, valid ->
        val point = data.obj("snapshot")
        val rows = data.obj("page").rows("documents")
        val bounds = if (route.kind == "credit" && route.live) emptyMap() else issuedBounds(point)
        NessieSection(title = session.docText(route.kind + ".inventory")) {
            DocumentCoverage(session, point)
            if (rows.isEmpty()) NessieEmptyState(session.docText("empty." + if (route.client == null) route.kind else "filtered"))
            for (value in rows) {
                NessieListRow(value.text("number"), subtitle = session.issuedSubtitle(value), accessory = NessieRowAccessory.Chevron, onClick = {
                    if (current() && valid()) session.open(books.entities.path(clientsQuery(route.root + "/" + value.id, bounds)))
                })
            }
            NessieNotice(session.docText("coverage.page"))
        }
        val paging = route.paging
        val next = data.text("nextCursor")
        fun go(token: String?) {
            if (current() && valid()) session.open(books.entities.path(paging.address(base(client, size), token)))
        }
        if (paging.stack.isNotEmpty() || next.isNotEmpty()) NessiePageMargin {
            NessiePager(paging.stack.size + 1, next.isNotEmpty(), { go(null) }, { if (next.isNotEmpty()) go(next) })
        }
    }
}

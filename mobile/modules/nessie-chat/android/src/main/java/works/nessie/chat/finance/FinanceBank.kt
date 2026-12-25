package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val BANK_ROOT = CASH_ROOT + "reconciliation"
internal val bankTabs = listOf("unmatched", "matched", "statements")
internal fun PageSession.bank(key: String, vararg args: Pair<String, Any?>) = finance("bank.$key", *args)

internal class BankAddress(val session: PageSession) {
    val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
    val tab = params["tab"] ?: "unmatched"
    val statements = tab == "statements"
    val account = params["account"]?.lowercase()
    val importing = session.uri.pathSegments.getOrNull(4) == "import"
    val record = session.uri.pathSegments.getOrNull(4)?.takeUnless { importing }?.lowercase()
    val page = params["page"]?.toIntOrNull() ?: 1
    val filters = buildMap {
        account?.let { put("accountId", it) }
        if (record != null && !statements) {
            put("lineId", record)
            put("lineHistoryPage", "1")
        } else {
            put("statementView", tab)
            (record ?: params["statement"])?.let { put("statementId", it) }
            params["search"]?.let { put("search", it) }
        }
    }

    suspend fun read(): JSONObject {
        require(tab in bankTabs && (record == null || financeId(record)) && (account == null || financeId(account)))
        val data = session.cashPage("reconciliation", page, filters)
        require(data.rows("rows").all { row ->
            (record == null || row.id == record) && financeId(row.text("accountId")) &&
                (account == null || account == row.text("accountId")) && row.text("currency") in recordFinanceScales &&
                (if (statements) row.obj("statement").id == row.id else row.isNull("statement"))
        })
        return data
    }
}

internal class BankScope(
    val route: BankAddress, val data: JSONObject, val current: () -> Boolean, val refresh: () -> Unit,
) {
    val session = route.session
    val locale = session.copy.locale
    val row = data.rows("rows").firstOrNull() ?: JSONObject()
    val write = data.optBoolean("reconcile")
    fun path(tab: String, record: String? = null, statement: String? = null) =
        clientsQuery(BANK_ROOT + record?.let { "/$it" }.orEmpty(),
            mapOf("tab" to tab, "account" to route.account, "statement" to statement,
                "entityId" to route.params["entityId"]))
    fun open(path: String) { if (current()) session.open(path) }
    fun entry(id: String) = open(CASH_ROOT + "transactions/" + id)
    fun statement(id: String) = open(path("statements", id))
}

@Composable
internal fun FinanceBank(session: PageSession) {
    val route = remember(session) { BankAddress(session) }
    val actions = rememberActions()
    FinanceScreen(session, session.cashText(if (route.importing) "action.import" else "reconciliation"), actions) {
        FinanceRead(session, actions, { route.read() }) { page, valid ->
            val scope = BankScope(route, page, valid, actions::refresh)
            when {
                route.importing -> {
                    if (!scope.write || page.obj("selectedAccount").optBoolean("archived")) NessiePageMargin {
                        NessieNotice(session.cashText(if (scope.write) "accountArchived" else "denied"))
                    } else BankImport(scope)
                }
                route.record == null -> BankInventory(scope)
                scope.row.id.isEmpty() -> NessiePageMargin { NessieNotice(session.bank("missing")) }
                else -> {
                    BankProposals(scope)
                    if (route.statements) BankStatement(scope) else BankLine(scope)
                }
            }
        }
    }
}

@Composable
private fun BankInventory(scope: BankScope) {
    val session = scope.session
    val route = scope.route
    val page = route.page
    val account = scope.data.obj("selectedAccount")
    var search by remember { mutableStateOf(route.params["search"].orEmpty()) }
    val detail = financeFilterDetail(account.text("title"), route.params["statement"]?.let { session.bank("statement") },
        route.params["search"])
    var showing by remember { mutableStateOf(false) }
    val leave = financeLeave()
    fun go(path: String) = leave { scope.open(path) }
    NessieTabStrip(route.tab, { go(scope.path(it)) }, bankTabs.map { NessieTab(it, session.bank(it)) })
    NessieSection {
        var tools by remember { mutableStateOf(false) }
        NessieDisclosure(session.finance("common.header.moreActions"), tools, { tools = it }) {
            if (scope.write && !account.optBoolean("archived")) NessieButton(session.cashText("action.import"),
                { go(scope.path(route.tab, "import")) }, variant = NessieButtonVariant.Primary, fullWidth = true)
            FinanceLink(session.finance("bankSettings.tabs.banks"), "/admin/finance", scope::open)
        }
    }
    NessiePageMargin {
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }, detail = detail) {
            if (route.account != null) NessieValueRow(session.cashText("account"), account.text("title"))
            if (route.params.containsKey("statement")) {
                NessieButton(session.bank("showAllLines"), { go(scope.path(route.tab)) })
            }
            NessieTextField(search, { search = it }, session.cashText("search"))
            NessieButton(session.cashText("search"), {
                go(clientsQuery(BANK_ROOT, route.params - "page" + ("search" to search)))
            }, enabled = search.length <= 160)
            NessieButton(session.finance("operations.audit.clearFilters"), {
                go(clientsQuery(BANK_ROOT, mapOf("tab" to route.tab, "entityId" to route.params["entityId"])))
            })
        }
    }
    BankProposals(scope)
    val rows = scope.data.rows("rows")
    if (rows.isEmpty()) NessiePageMargin { NessieNotice(session.bank("empty." + route.tab)) }
    else NessieSection(title = session.bank(route.tab)) {
        for (row in rows) {
            val state = session.bank(if (row.obj("statement").optBoolean("closed")) "closed" else "open")
            val parts = listOf(row.text("account"), financeDay(row.text("date"), scope.locale), row.text("reference"))
            val title = if (route.statements) row.obj("statement").text("filename").ifEmpty { session.bank("pasted") }
                else row.text("title")
            NessieDataRow(title, subtitle = parts.filter(String::isNotEmpty).joinToString(" · "),
                amount = financeAmount(row, scope.locale), status = state.takeIf { route.statements }) {
                go(scope.path(route.tab, row.id))
            }
        }
    }
    fun jump(next: Int) = go(clientsQuery(BANK_ROOT, route.params + ("page" to next.toString())))
    NessiePageMargin { NessiePager(page, page * 25 < scope.data.optInt("total"), { jump(page - 1) }, { jump(page + 1) }) }
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.cashText(key: String) = finance("cash." + key)
internal const val CASH_ROOT = "/finance/live/cash/"

internal suspend fun PageSession.cashPage(
    area: String, page: Int = 1, filters: Map<String, String> = emptyMap(),
): JSONObject {
    val fields = filters + mapOf("area" to area, "page" to page.toString())
    val data = financeRead(clientsQuery("cash", fields))
    val rows = data.getJSONArray("rows").rows()
    require(data.getBoolean("read") && data.get("write") is Boolean && data.get("reconcile") is Boolean &&
        data.text("area") == area && data.getInt("page") == page && rows.size <= data.getInt("total") &&
        rows.size <= 25 && rows.size == data.getJSONArray("rows").length() && rows.all { financeId(it.id) } &&
        rows.map { it.id }.distinct().size == rows.size &&
        (filters["accountId"] == null || data.obj("selectedAccount").id == filters["accountId"]) &&
        (filters["entryId"] == null || data.obj("selectedEntry").id == filters["entryId"]))
    return data
}

internal class CashLocation(session: PageSession) {
    val path = requireNotNull(session.uri.path)
    val area = session.uri.pathSegments[3]
    val account = session.uri.pathSegments.getOrNull(4)?.lowercase()
    val list = if (account == null) area else "transactions"
    val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
    val page = params["page"]?.toIntOrNull() ?: 1

    suspend fun read(session: PageSession): JSONObject {
        val fields = params.filterKeys { it in setOf("search", "since", "until", "tagId", "categoryId") }.toMutableMap()
        if (account != null) fields["accountId"] = account
        params["schedule"]?.let { fields["scheduleId"] = it; fields["includeScheduleName"] = "true" }
        if (area == "receipts" && params["status"] != "all") fields["receiptStatus"] = params["status"] ?: "auto"
        return session.cashPage(list, page, fields)
    }
}

@Composable
internal fun FinanceCashList(session: PageSession) {
    val route = remember(session.route.address) { CashLocation(session) }
    val actions = rememberActions()
    val title = if (route.account == null) session.finance("menu." + route.area) else session.cashText("ledger")
    FinanceScreen(session, title, actions) {
        FinanceRead(session, actions, { route.read(session) }, accessDoorway = true) { data, current ->
            val open: (String) -> Unit = { if (current()) session.open(it) }
            if (route.account != null) CashAccount(session, route, data, open)
            CashListActions(session, route, data, open)
            FinanceCashFilters(session, route, data, open)
            if (route.account == null && route.area in listOf("accounts", "transactions")) {
                CashProposalList(session, route.area, data.getBoolean("write"), current, actions::refresh)
            }
            CashRows(session, route, data, open)
        }
    }
}

@Composable
private fun CashListActions(session: PageSession, route: CashLocation, page: JSONObject, open: (String) -> Unit) {
    val add = when (route.list) {
        "accounts" -> "account"
        "transactions" -> "entry"
        "receipts" -> "receipt"
        "suppliers" -> "supplier"
        else -> null
    }
    val writable = page.getBoolean("write") && !page.obj("selectedAccount").optBoolean("archived")
    if (writable && add != null) NessiePageMargin {
        NessieButton(session.cashText("action.$add"), { open(clientsQuery(route.path + "/edit/" + add, route.params)) },
            variant = NessieButtonVariant.Primary, fullWidth = true)
    }
    if (route.list == "transactions") NessieSection {
        var showing by remember { mutableStateOf(false) }
        val title = if (route.account == null) session.finance("common.header.moreActions")
            else session.cashText("manageAccount")
        NessieDisclosure(title, showing, { showing = it }) {
            fun edit(name: String) = clientsQuery(route.path + "/edit/" + name, route.params)
            if (writable) FinanceLink(session.cashText("action.transfer"), edit("transfer"), open)
            if (route.account != null) {
                FinanceLink(session.finance("menu.schedules"), CASH_ROOT + "schedules?account=" + route.account, open)
                if (page.getBoolean("write")) {
                    val change = if (writable) "archiveAccount" else "reactivateAccount"
                    for (name in listOf("renameAccount", change)) {
                        FinanceLink(session.cashText("action.$name"), edit(name), open)
                    }
                }
            } else {
                FinanceLink(session.finance("menu.templates"), CASH_ROOT + "templates", open)
                FinanceLink(session.finance("menu.schedules"), CASH_ROOT + "schedules", open)
            }
        }
    }
    if (route.account != null) return
    when (route.area) {
        "receipts" -> if (page.getBoolean("write")) {
            FinanceRead(session, rememberActions(), {
                try {
                    " (" + session.financeRead("expense-review/count").getInt("pending") + ")"
                } catch (cancelled: kotlinx.coroutines.CancellationException) {
                    throw cancelled
                } catch (_: Exception) { "" }
            }) { count, valid ->
                NessieSection {
                    FinanceLink(session.finance("employee.queue") + count, CASH_ROOT + "receipts?tab=review") {
                        if (valid()) open(it)
                    }
                }
            }
        }
        "accounts" -> NessieSection { FinanceLink(session.finance("bankSettings.tabs.banks"), "/admin/finance", open) }
        "suppliers" -> NessieSection { FinanceLink(session.finance("payables.billsTab"), CASH_ROOT + "suppliers/bills", open) }
    }
}

@Composable
private fun CashAccount(session: PageSession, route: CashLocation, page: JSONObject, open: (String) -> Unit) {
    val row = page.obj("selectedAccount")
    val archived = row.optBoolean("archived")
    val locale = session.copy.locale
    NessieSection(title = row.text("title")) {
        NessieValueRow(session.cashText("status"), session.cashText(if (archived) "archived" else "active"))
        NessieValueRow(session.cashText("opening"), financeAmount(row, locale, row.text("opening")))
        NessieValueRow(session.cashText(if ("until" in route.params) "balanceThrough" else "balance"), financeAmount(row, locale))
        FinanceLink(session.cashText("reconciliation"), CASH_ROOT + "reconciliation?tab=unmatched&account=" + row.id, open)
    }
}

@Composable
private fun CashRows(session: PageSession, route: CashLocation, data: JSONObject, open: (String) -> Unit) {
    val rows = data.rows("rows")
    val area = route.list
    val locale = session.copy.locale
    if (rows.isEmpty()) NessieEmptyState(session.cashText("empty"))
    else NessieSection(title = session.finance("menu." + area)) {
        for (row in rows) {
            val kind = row.text("kind")
            val matched = row.optBoolean("matched")
            val state = when (area) {
                "accounts" -> if (row.optBoolean("archived")) "archived" else "active"
                "transactions" -> if (matched) "matched" else "unmatched"
                "receipts" -> row.text("receiptStatus").ifEmpty { if (matched) "posted" else "unposted" }
                else -> null
            }
            val detail = listOf(financeDay(row.text("date"), locale), row.text("reference"),
                if (route.account == null) row.text("account") else "", row.text("transferAccount"),
                if (kind.isEmpty()) "" else session.cashText("kind." + kind)).filter { it.isNotEmpty() }.joinToString(" · ")
            NessieDataRow(row.text("title"), subtitle = detail, status = state?.let { session.cashText(it) },
                amount = if (row.isNull("amount")) null else financeAmount(row, locale)) {
                open(CASH_ROOT + area + "/" + row.id)
            }
        }
    }
    fun jump(page: Int) = open(clientsQuery(route.path, route.params + ("page" to page.toString())))
    NessiePageMargin {
        NessiePager(route.page, route.page * 25 < data.getInt("total"), { jump(route.page - 1) }, { jump(route.page + 1) })
    }
}

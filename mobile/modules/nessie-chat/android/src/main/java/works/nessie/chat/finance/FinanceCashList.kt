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
        FinanceRead(session, actions, { route.read(session) }) { data, current ->
            val open: (String) -> Unit = { if (current()) session.open(it) }
            if (route.account != null) CashAccount(session, route, data, open)
            CashListActions(session, route, data, open)
            FinanceCashFilters(session, route, data, open)
            if (route.account == null && route.area in listOf("accounts", "transactions")) {
                CashProposalList(session, route.area, open)
            }
            CashRows(session, route, data, open)
        }
    }
}

@Composable
private fun CashListActions(session: PageSession, route: CashLocation, page: JSONObject, open: (String) -> Unit) {
    val add = when (route.list) {
        "accounts" -> listOf("account")
        "transactions" -> listOf("entry", "transfer")
        "receipts" -> listOf("receipt")
        "suppliers" -> listOf("supplier")
        else -> emptyList()
    }
    if (page.getBoolean("write") && !page.obj("selectedAccount").optBoolean("archived")) {
        for (action in add) NessiePageMargin {
            NessieButton(session.cashText("action." + action), {
                open(clientsQuery(route.path + "/edit/" + action, route.params))
            }, fullWidth = true)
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
        "transactions" -> NessieSection {
            FinanceLink(session.finance("menu.templates"), CASH_ROOT + "templates", open)
            FinanceLink(session.finance("menu.schedules"), CASH_ROOT + "schedules", open)
        }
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
        FinanceLink(session.finance("menu.schedules"), CASH_ROOT + "schedules?account=" + row.id, open)
    }
    if (page.getBoolean("write")) NessieSection(title = session.cashText("manageAccount")) {
        for (action in listOf("renameAccount", if (archived) "reactivateAccount" else "archiveAccount")) {
            FinanceLink(session.cashText("action." + action), clientsQuery(route.path + "/edit/" + action, route.params), open)
        }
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

@Composable
private fun CashProposalList(session: PageSession, area: String, open: (String) -> Unit) {
    FinanceRead(session, rememberActions(), {
        val response = try {
            session.page(FINANCE_API + "/cash/effect-proposals?kind=" + area).getJSONArray("data")
        } catch (error: PageFailure) {
            if (error.code == "HTTP_403") org.json.JSONArray() else throw error
        }
        val allowed = if (area == "accounts") listOf("account") else listOf("entry", "transfer")
        val rows = response.rows()
        require(rows.size == response.length() && rows.all {
            financeId(it.id) && it.text("teamId") == session.route.team && it.text("organizationId") == session.route.organization &&
                it.obj("review").obj("command").text("action") in allowed
        })
        rows
    }) { rows, valid ->
        if (rows.isNotEmpty()) NessieSection(title = session.finance("cashEffects.approvals")) {
            for (row in rows) {
                val command = row.obj("review").obj("command")
                val action = command.text("action")
                val detail = command.text(if (action == "account") "name" else "description")
                NessieListRow(session.cashText("action." + action), subtitle = detail, accessory = NessieRowAccessory.Chevron,
                    onClick = { if (valid()) open(CASH_ROOT + area + "?proposal=" + row.id) })
            }
        }
    }
}

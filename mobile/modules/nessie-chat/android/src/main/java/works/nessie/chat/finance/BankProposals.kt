package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun BankProposals(scope: BankScope) {
    val route = scope.route
    val session = scope.session
    val line = route.record != null && !route.statements
    val path = when {
        route.record == null -> "cash/statement-import-proposals"
        line -> "cash/bank-lines/" + route.record + "/proposals"
        else -> "cash/statements/" + route.record + "/proposals"
    }
    fun accepts(item: JSONObject): Boolean {
        val info = item.obj("review")
        if (info.text("currency") !in recordFinanceScales || !financeId(info.text("accountId")) ||
            (route.record != null && info.text("accountId") != scope.row.text("accountId"))) return false
        if (line) return item.text("operation") == "finance.cash.match_group" && info.text("lineId") == route.record &&
            info.text("currency") == scope.row.text("currency") && info.text("lineAmount") == scope.row.text("amount")
        if (item.text("operation") != "finance.cash.statement") return false
        return if (route.record == null) info.text("action") == "statementImport" && info.isNull("statementId")
            else info.text("statementId") == route.record &&
                info.text("action") in listOf("statementClose", "statementCorrect", "statementReopen")
    }
    fun approve(item: JSONObject): Boolean {
        if (!scope.write) return false
        val info = item.obj("review")
        if (!line) return route.record == null || info.optInt("revision") == scope.row.obj("statement").optInt("revision")
        val previous = info.rows("previousEntries").map { it.id }.toSet()
        val last = scope.row.obj("matchHistory").rows("rows").firstOrNull()?.text("key").orEmpty()
        return !scope.row.optBoolean("locked") && last == info.text("previousMatchKey") &&
            previous == scope.row.rows("matchedEntries").map { it.id }.toSet()
    }
    fun label(item: JSONObject): String {
        val info = item.obj("review")
        if (line) return when (info.rows("entries").size) {
            0 -> session.cashText("action.unmatch")
            1 -> session.cashText("action.match")
            else -> session.bank("matchSelected")
        }
        if (info.text("action") == "statementImport") return session.bank("saveImport")
        return session.bank("action." + info.text("action").removePrefix("statement").lowercase())
    }
    FinanceProposalFeed(session, path, session.finance("cashEffects.approvals"), route.params["proposal"],
        scope.current, scope.refresh, ::accepts, ::approve, ::label,
        open = { scope.open(clientsQuery(requireNotNull(session.uri.path), route.params + ("proposal" to it))) },
        include = { route.account == null || it.obj("review").text("accountId") == route.account }) { item, valid ->
        val info = item.obj("review")
        NessieSection(title = info.text("accountName")) {
            if (line) {
                NessieValueRow(info.text("lineDescription"), financeAmount(info, scope.locale, info.text("lineAmount")))
                NessieValueRow(financeDay(info.text("lineDate"), scope.locale), info.text("lineReference"))
                BankComparison(scope, info.rows("previousEntries"), info.rows("entries"))
            } else {
                NessieValueRow(session.bank("statement"), info.text("filename").ifEmpty { session.bank("pasted") })
                NessieValueRow(financeDay(info.text("endDate"), scope.locale), financeAmount(info, scope.locale, info.text("closingAmount")))
                if (!info.isNull("nextEndDate")) {
                    val next = financeAmount(info, scope.locale, info.text("nextClosingAmount"))
                    NessieValueRow("→ " + financeDay(info.text("nextEndDate"), scope.locale), next)
                }
                for (key in listOf("recordedBalance", "difference")) {
                    if (!info.isNull(key)) NessieValueRow(session.bank(key), financeAmount(info, scope.locale, info.text(key)))
                }
                if (!info.isNull("reason")) NessieValueRow(session.bank("reason"), info.text("reason"))
                if (route.record == null && item.text("status") == "completed") {
                    NessieButton(session.bank("viewStatement"), {
                        if (valid()) scope.statement(item.obj("receipt").text("resultId"))
                    })
                }
            }
            if (item.text("status") == "pending" && !approve(item)) NessieNotice(session.cashText("conflict"))
        }
        if (info.text("action") == "statementImport") BankRows(session, info)
    }
}

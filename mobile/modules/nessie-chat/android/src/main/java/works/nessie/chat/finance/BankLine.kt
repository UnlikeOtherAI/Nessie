package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.math.BigDecimal

private class BankMatch(val line: JSONObject, val next: List<JSONObject> = emptyList()) {
    val previous = line.rows("matchedEntries")
    val total = next.sumOf { it.text("amount").toBigDecimalOrNull() ?: BigDecimal.ZERO }
    val ready = next.size in 1..20 && next.map { it.id }.distinct().size == next.size &&
        line.text("amount").toBigDecimalOrNull()?.compareTo(total) == 0 &&
        next.all { it.text("currency") == line.text("currency") && it.text("amount").toBigDecimalOrNull() != null }

    fun command(): JSONObject? {
        if (line.optBoolean("locked") || (if (previous.isEmpty()) !ready else next.isNotEmpty())) return null
        return JSONObject().put("action", "matchGroup").put("lineId", line.id).put("entryIds", JSONArray(next.map { it.id }))
            .put("expectedEntryIds", JSONArray(previous.map { it.id }))
    }
}

@Composable
internal fun BankLine(scope: BankScope) {
    val session = scope.session
    val row = scope.row
    val matched = row.rows("matchedEntries")
    var decision by remember { mutableStateOf<BankMatch?>(null) }
    NessieSection(title = row.text("title")) {
        NessieValueRow(session.cashText("reference"), row.text("reference"))
        NessieValueRow(session.cashText("account"), row.text("account"))
        NessieValueRow(financeDay(row.text("date"), scope.locale), financeAmount(row, scope.locale))
        row.optJSONObject("source")?.let { source ->
            val label = session.bank("fromStatement", "row" to source.optInt("row"),
                "date" to financeDay(source.text("endDate"), scope.locale))
            NessieListRow(label, subtitle = source.text("filename"), accessory = NessieRowAccessory.Chevron,
                onClick = { scope.statement(source.text("statementId")) })
        }
        for (entry in matched) {
            val amount = financeAmount(row, scope.locale, entry.text("amount"))
            NessieListRow(entry.text("description"), subtitle = financeDay(entry.text("date"), scope.locale) + " · " + amount,
                accessory = NessieRowAccessory.Chevron, onClick = { scope.entry(entry.id) })
        }
        if (row.optBoolean("locked")) NessieNotice(session.bank("lockedLine"))
    }
    if (scope.write && !row.optBoolean("locked")) {
        val value = decision
        when {
            value != null -> {
                val label = when {
                    value.previous.isNotEmpty() -> session.cashText("action.unmatch")
                    value.next.size > 1 -> session.bank("matchSelected")
                    else -> session.cashText("action.match")
                }
                NessieSection(title = label) {
                    BankComparison(scope, value.previous, value.next)
                    if (value.previous.map { it.id }.toSet() == matched.map { it.id }.toSet()) {
                        CashSave(session, label, value.command(), scope.current) { scope.refresh() }
                    } else NessieNotice(session.cashText("conflict"), tone = NessieTone.Warning)
                    NessieButton(session.finance("cancel"), { decision = null })
                }
            }
            matched.isEmpty() -> BankCandidates(scope) { decision = it }
            else -> NessiePageMargin {
                NessieButton(session.cashText("action.unmatch"), { decision = BankMatch(row) }, fullWidth = true)
            }
        }
    }
    BankHistory(scope)
}

@Composable
private fun BankCandidates(scope: BankScope, review: (BankMatch) -> Unit) {
    val session = scope.session
    var selected by remember { mutableStateOf(emptyList<JSONObject>()) }
    var combine by remember { mutableStateOf(false) }
    var page by remember { mutableIntStateOf(1) }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    FinanceUnsaved(selected.isNotEmpty())
    fun label(item: JSONObject) = listOf(item.text("title"), item.text("reference"),
        financeDay(item.text("date"), scope.locale), financeAmount(item, scope.locale))
        .filter(String::isNotEmpty).joinToString(" · ")
    NessieSection(title = session.bank("candidates")) {
        NessieNotice(session.bank(if (combine) "combineHelp" else "candidateHelp"))
        NessieButton(session.bank(if (combine) "exactOnly" else "combine"), {
            combine = !combine
            page = 1
            selected = emptyList()
        })
        NessieTextField(search, { search = it }, session.bank("findTransaction"))
        NessieButton(session.cashText("search"), { query = search; page = 1 }, enabled = search.length <= 160)
        if (combine) {
            val match = BankMatch(scope.row, selected)
            val total = financeAmount(scope.row, scope.locale, match.total.toPlainString())
            NessieNotice(session.bank("selectedTotal", "selected" to total, "amount" to financeAmount(scope.row, scope.locale)))
            for (entry in selected) NessieSwitchRow(label(entry), true, { selected = selected.filterNot { it.id == entry.id } })
            NessieButton(session.bank("matchSelected"), { review(match) }, enabled = match.ready)
        }
        key(page, query, combine) {
            val number = page
            val filters = mutableMapOf("candidateFor" to scope.row.id, "search" to query)
            if (combine) filters["candidateGroup"] = "true"
            FinanceRead(session, rememberActions(), {
                session.cashPage("reconciliation", number, filters).apply {
                    require(optBoolean("reconcile") && rows("rows").all {
                        it.text("accountId") == scope.row.text("accountId") && it.text("currency") == scope.row.text("currency")
                    })
                }
            }) { data, valid ->
                val entries = data.rows("rows")
                if (entries.isEmpty()) NessieNotice(session.bank("empty.candidates"))
                for (entry in entries) {
                    if (combine) {
                        if (selected.none { it.id == entry.id }) NessieButton(label(entry), {
                            if (valid() && selected.size < 20) selected = selected + entry
                        }, fullWidth = true, enabled = selected.size < 20)
                    } else {
                        val match = BankMatch(scope.row, listOf(entry))
                        NessieButton(session.bank("selectMatch", "name" to label(entry)), {
                            if (valid()) review(match)
                        }, fullWidth = true, enabled = match.ready)
                    }
                }
                NessiePager(page, page * 25 < data.optInt("total"), { page-- }, { page++ })
            }
        }
        FinanceLink(session.bank("viewTransactionList"), CASH_ROOT + "transactions", scope::open)
    }
}

@Composable
internal fun BankComparison(
    scope: BankScope, previous: List<JSONObject>, next: List<JSONObject>,
    // Set where the web opens each transaction from the comparison.
    open: ((String) -> Unit)? = null,
) {
    val leave = financeLeave()
    fun title(item: JSONObject) = item.text("description").ifEmpty { item.text("title") }
    fun detail(item: JSONObject) = financeDay(item.text("date"), scope.locale) + " · " +
        financeAmount(scope.row, scope.locale, item.text("amount"))
    for ((key, entries) in listOf("before" to previous, "after" to next)) {
        val label = scope.session.finance("bankHistory.$key")
        if (open != null && entries.isNotEmpty()) {
            NessieListRow(label)
            for (item in entries) NessieListRow(title(item), subtitle = detail(item),
                accessory = NessieRowAccessory.Chevron, onClick = { leave { open(item.id) } })
        } else NessieValueRow(label, if (entries.isEmpty()) scope.session.finance("bankHistory.noMatch")
            else entries.joinToString("\n") { title(it) + " · " + detail(it) })
    }
}

@Composable
private fun BankHistory(scope: BankScope) {
    val first = scope.row.obj("matchHistory")
    if (first.optInt("total") <= 0) return
    val session = scope.session
    var page by remember { mutableIntStateOf(1) }
    @Composable fun events(history: JSONObject) {
        for (event in history.rows("rows")) {
            NessieListRow(session.copy.date(event.text("at")))
            BankComparison(scope, event.rows("previousEntries"), event.rows("entries"), scope::entry)
            FinanceLink(session.cashText("operationLookup"), CASH_ROOT + "operations?key=" + event.text("key"), scope::open)
        }
    }
    NessieSection(title = session.finance("bankHistory.title")) {
        if (page == 1) events(first) else key(page) {
            val filters = scope.route.filters + ("lineHistoryPage" to page.toString())
            FinanceRead(session, rememberActions(), {
                val line = session.cashPage("reconciliation", filters = filters).rows("rows").single()
                require(line.id == scope.row.id)
                line.obj("matchHistory")
            }) { data, _ -> events(data) }
        }
        NessiePager(page, page * 25 < first.optInt("total"), { page-- }, { page++ })
    }
}

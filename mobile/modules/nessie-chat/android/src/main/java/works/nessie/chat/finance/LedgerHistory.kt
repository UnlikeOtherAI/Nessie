package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun LedgerHistory(scope: LedgerScope) {
    val session = scope.session
    if (scope.canPost) NessiePageMargin {
        NessieButton(session.ledger("newJournal"), { scope.open("/journals/new") }, fullWidth = true)
    }
    HistoryFilters(scope)
    FinanceRead(session, rememberActions(), {
        val query = scope.params - "entityId"
        val path = if (query.isEmpty()) "general-ledger/history" else clientsQuery("general-ledger/history", query)
        session.financeRead(path).apply {
            val pin = text("throughSequence")
            require(ledgerSequence.matches(pin) && (scope.params["throughSequence"] ?: pin) == pin &&
                (isNull("next") || ledgerSequence.matches(text("next"))))
            val rows = getJSONArray("rows")
            require(rows.length() <= 50 && rows.rows().size == rows.length() &&
                rows.rows().all { financeId(it.id) && ledgerSequence.matches(it.text("sequence")) })
        }
    }) { page, valid ->
        val rows = page.rows("rows")
        if (rows.isEmpty()) NessiePageMargin { NessieNotice(session.ledger("noHistory")) }
        else NessieSection {
            for (row in rows) {
                val label = session.ledgerEvent(row)
                val detail = session.ledgerSubtitle(row)
                if (row.text("action") in listOf("post", "reverse")) {
                    NessieListRow(label, subtitle = detail, accessory = NessieRowAccessory.Chevron,
                        onClick = { if (valid()) scope.journal(row.id, scope.params) })
                } else NessieListRow(label, subtitle = detail)
            }
        }
        val next = page.text("next")
        fun move(cursor: String) {
            if (valid()) scope.open("/history", scope.params +
                mapOf("before" to cursor, "throughSequence" to page.text("throughSequence")))
        }
        if ("before" in scope.params || next.isNotEmpty()) NessieSection {
            if ("before" in scope.params) NessieListRow(session.ledger("newest"),
                accessory = NessieRowAccessory.Chevron, onClick = { move("") })
            if (next.isNotEmpty()) NessieListRow(session.ledger("older"),
                accessory = NessieRowAccessory.Chevron, onClick = { move(next) })
        }
    }
}

@Composable
private fun HistoryFilters(scope: LedgerScope) {
    val session = scope.session
    var account by remember { mutableStateOf(scope.params["accountId"].orEmpty()) }
    var from by remember { mutableStateOf(scope.params["from"].orEmpty()) }
    var until by remember { mutableStateOf(scope.params["until"].orEmpty()) }
    val params = scope.params
    val name = params["accountId"]?.let { id ->
        scope.accounts.firstOrNull { it.id == id }?.let(::ledgerName) ?: session.cashText("account")
    }
    val detail = financeFilterDetail(name, session.filterPeriod(params["from"], params["until"]))
    var expanded by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieDisclosure(session.finance("financeHelp.terms.filters"), expanded, { expanded = it }, detail = detail) {
            NessieFormField(session.cashText("account")) {
                val choices = scope.accounts.map { NessieOption(it.id, ledgerName(it)) }
                NessieSelect(session.ledger("choose"), account, { account = it },
                    listOf(NessieOption("", session.reportText("allEntries"))) + choices)
            }
            FinanceDayInput(session, session.cashText("from"), from, { from = it }, required = false)
            FinanceDayInput(session, session.cashText("to"), until, { until = it }, required = false)
            NessieButton(session.reportText("apply"), {
                scope.open("/history", mapOf("accountId" to account, "from" to from, "until" to until,
                    "throughSequence" to scope.params["throughSequence"].orEmpty()))
            }, enabled = until.isEmpty() || from <= until, fullWidth = true)
            NessieButton(session.finance("operations.audit.clearFilters"), { scope.open("/history") })
        }
    }
}

internal fun PageSession.ledgerEvent(row: JSONObject) =
    "#" + row.text("sequence") + " · " + ledger(row.text("journalKind").ifEmpty { row.text("action") })

internal fun PageSession.ledgerCoverage(row: JSONObject) = ledger("closeCoverage",
    "count" to row.getInt("pending"), "from" to row.text("from"), "until" to row.text("until"))

private fun PageSession.ledgerSubtitle(row: JSONObject) = listOfNotNull(
    row.text("date"), row.text("memo"), row.optJSONObject("account")?.let(::ledgerName),
    row.optJSONObject("closeCoverage")?.let { ledgerCoverage(it) }, row.text("actorId"), row.text("recordedAt")
).filter { it.isNotEmpty() }.joinToString(" · ")

@Composable
internal fun LedgerJournal(scope: LedgerScope, id: String) {
    val session = scope.session
    val pin = scope.params["throughSequence"]
    FinanceRead(session, rememberActions(), {
        val query = pin?.let { "?throughSequence=$it" }.orEmpty()
        session.financeRead("general-ledger/journals/$id$query").apply {
            val journal = getJSONObject("journal")
            val lines = journal.getJSONArray("lines")
            require(journal.id == id && text("currency") == scope.book.text("currency") &&
                lines.length() in 2..100 && lines.rows().size == lines.length() &&
                lines.rows().all { it.getString("accountId") == it.getJSONObject("account").id })
            journal.getJSONArray("sources")
        }
    }) { page, valid ->
        val row = page.obj("journal")
        NessieSection(title = session.ledgerEvent(row)) {
            NessieValueRow(session.ledger("effectiveDate"), row.text("date"))
            NessieValueRow(session.ledger("memo"), row.text("memo"))
            NessieValueRow(session.ledger("recorded"), row.text("recordedAt"))
            NessieValueRow(session.ledger("actor"), row.text("actorId"))
            row.optJSONObject("priorPeriodSource")?.let { source ->
                NessieValueRow(session.ledger("sourceDate"), source.text("sourceDate"))
                NessieValueRow(session.ledger("priorPeriodReason"), source.text("reason"))
            }
        }
        LedgerLines(session, row.rows("lines"), page, row.rows("sources"))
        val original = row.text("reversesId")
        val related = original.ifEmpty { row.text("reversedById") }
        if (related.isNotEmpty()) NessieSection {
            NessieListRow(session.ledger(if (original.isEmpty()) "viewReversal" else "originalJournal"),
                accessory = NessieRowAccessory.Chevron, onClick = { if (valid()) scope.journal(related, scope.params) })
        } else if (pin == null && scope.write) Reversal(scope, id, valid)
    }
}

@Composable
private fun Reversal(scope: LedgerScope, id: String, valid: () -> Boolean) {
    var expanded by remember { mutableStateOf(false) }
    var date by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf("") }
    val session = scope.session
    NessiePageMargin {
        NessieDisclosure(session.ledger("reverseJournal"), expanded, { expanded = it }) {
            NessieNotice(session.ledger("reverseHelp"))
            FinanceDayInput(session, session.ledger("effectiveDate"), date, { date = it })
            LedgerInput(session, "reason", reason) { reason = it }
            val eligible = date >= scope.book.text("opensOn") && date > scope.book.text("closedThrough")
            val command = if (eligible) reason.ledgerText()?.let {
                JSONObject().put("action", "reverse").put("journalId", id).put("date", date).put("memo", it)
            } else null
            LedgerSave(scope, "reverseJournal", command, valid)
        }
    }
}

@Composable
internal fun LedgerLines(session: PageSession, lines: List<JSONObject>, money: JSONObject, sources: List<JSONObject>) {
    if (lines.isNotEmpty()) NessieSection {
        for (line in lines) {
            val label = session.ledger(line.text("side")) + " · " + ledgerName(line.obj("account"))
            NessieValueRow(label, financeAmount(money, session.copy.locale, line.text("amount")))
        }
    }
    if (sources.isNotEmpty()) NessieSection(title = session.ledger("sources")) {
        for (source in sources) NessieValueRow(session.ledger(source.text("kind")), source.id)
    }
}

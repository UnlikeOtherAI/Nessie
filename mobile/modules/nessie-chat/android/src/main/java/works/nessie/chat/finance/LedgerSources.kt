package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

@Composable
internal fun LedgerSources(scope: LedgerScope) {
    val session = scope.session
    val kind = scope.params["kind"] ?: "cash_entry"
    val leave = financeLeave()
    fun move(key: String, value: String) {
        val fields = if (key == "kind") scope.params - "after" - "selected" else scope.params
        scope.open("/sources", fields + (key to value))
    }
    FinanceRead(session, rememberActions(), {
        val query = scope.params - "selected" - "entityId" + ("kind" to kind)
        session.financeRead(clientsQuery("general-ledger/sources", query)).apply {
            val rows = getJSONArray("rows")
            require(isNull("next") || financeId(text("next")))
            require(rows.length() <= 40 && rows.rows().size == rows.length())
            for (row in rows.rows()) {
                val ref = row.obj("ref")
                require(ref.text("kind") == kind && financeId(ref.id) &&
                    (row.isNull("journalId") || financeId(row.text("journalId"))))
                LocalDate.parse(row.getString("date"))
            }
        }
    }) { page, valid ->
        val rows = page.rows("rows")
        val selected = scope.params["selected"]
        if (selected != null) {
            NessiePageMargin { NessieButton(session.ledger("backToSources"), { leave { move("selected", "") } }) }
            val row = rows.singleOrNull { it.obj("ref").id == selected }
            if (row != null && scope.reviewable(row)) key(row.toString()) { LedgerMatch(scope, row, valid) }
            else NessiePageMargin { NessieNotice(session.ledger("errors.missing")) }
        } else {
            NessiePageMargin {
                var showing by remember { mutableStateOf(false) }
                NessieDisclosure(session.ledger("sourceType"), showing, { showing = it }, detail = session.ledger(kind)) {
                    LedgerSelect(session, "sourceType", kind, ledgerSources) { move("kind", it) }
                    NessieNotice(session.ledger("sourceHelp"))
                }
                val from = scope.params["from"]
                val until = scope.params["until"]
                if (from != null && until != null) NessieNotice("$from – $until")
                scope.params["throughSequence"]?.let { NessieNotice(session.ledger("sourceReportPin", "sequence" to it)) }
                if (rows.isEmpty()) NessieNotice(session.ledger("noSources"))
                if (rows.any { it.isNull("journalId") && it.isNull("postingAmount") }) {
                    NessieButton(session.finance("reporting.settings"), {
                        if (valid()) scope.open("/admin/finance", mapOf("section" to "reporting"))
                    })
                }
            }
            NessieSection {
                for (row in rows) SourceRow(scope, row, valid) { move("selected", row.obj("ref").id) }
                if ("after" in scope.params) NessieListRow(session.ledger("firstPage"),
                    accessory = NessieRowAccessory.Chevron, onClick = { if (valid()) move("after", "") })
                if (!page.isNull("next")) NessieListRow(session.ledger("nextPage"),
                    accessory = NessieRowAccessory.Chevron, onClick = { if (valid()) move("after", page.text("next")) })
            }
        }
    }
}

private fun LedgerScope.reviewable(row: JSONObject) = canPost && row.isNull("journalId") &&
    row.text("date") >= book.text("opensOn") && row.text("postingAmount").toBigDecimalOrNull()?.signum() == 1

@Composable
private fun SourceRow(scope: LedgerScope, row: JSONObject, valid: () -> Boolean, select: () -> Unit) {
    val session = scope.session
    val posted = row.optBoolean("postedBySequence")
    val status = when {
        !row.isNull("journalId") -> if (posted) "posted" else "postedLater"
        row.text("date") < scope.book.text("opensOn") -> "beforeOpening"
        row.isNull("postingAmount") -> "unmapped"
        row.text("date") <= scope.book.text("closedThrough") -> "closedSource"
        else -> "unposted"
    }
    val detail = listOf(row.text("date"), financeAmount(row, session.copy.locale), session.ledger(status)).joinToString(" · ")
    if (!row.isNull("journalId") || scope.reviewable(row)) {
        NessieListRow(row.text("label"), subtitle = detail, accessory = NessieRowAccessory.Chevron, onClick = {
            if (valid()) {
                if (row.isNull("journalId")) select()
                else scope.journal(row.text("journalId"), scope.params.filterKeys { posted && it == "throughSequence" })
            }
        })
    } else NessieListRow(row.text("label"), subtitle = detail)
}

@Composable
private fun LedgerMatch(scope: LedgerScope, row: JSONObject, valid: () -> Boolean) {
    val ref = row.obj("ref")
    val kind = ref.text("kind")
    FinanceRead(scope.session, rememberActions(), {
        if (kind !in listOf("cash_entry", "native_settlement", "native_refund")) JSONObject()
        else scope.session.financeRead("general-ledger/sources/$kind/" + ref.id + "/counterparts").apply {
            val rows = getJSONArray("rows")
            require(rows.rows().size == rows.length() && rows.rows().all {
                it.obj("ref").text("kind") in ledgerSources && financeId(it.obj("ref").id)
            })
        }
    }) { data, current ->
        if (data.optBoolean("more")) NessiePageMargin { NessieNotice(scope.session.ledger("moreMatches")) }
        LedgerJournalForm(scope, { valid() && current() }, row, data.rows("rows"))
    }
}

@Composable
internal fun LedgerJournalForm(
    scope: LedgerScope, valid: () -> Boolean, source: JSONObject? = null, matches: List<JSONObject> = emptyList(),
) {
    val session = scope.session
    var draft by remember { mutableStateOf(LedgerPosting.initial(scope.today, source)) }
    val start = remember { draft }
    FinanceUnsaved(draft != start)
    val currency = scope.book.text("currency")
    NessiePageMargin {
        if (source != null) SourceEvidence(scope, source, matches, draft) { draft = it }
        else {
            LedgerSelect(session, "journalKind", draft.kind, listOf("opening", "manual", "accrual", "adjustment")) {
                draft = draft.copy(kind = it, date = if (it == "opening") scope.book.text("opensOn") else draft.date)
            }
            FinanceDayInput(session, session.ledger("effectiveDate"), draft.date, { draft = draft.copy(date = it) })
        }
        LedgerInput(session, "memo", draft.memo) { draft = draft.copy(memo = it) }
        draft.lines.forEachIndexed { index, line ->
            fun update(value: LedgerLine) {
                draft = draft.copy(lines = draft.lines.toMutableList().apply { set(index, value) })
            }
            NessieFormField(session.ledger("line", "number" to index + 1), isRequired = true) {
                NessieSelect(session.ledger("account"), line.account, { update(line.copy(account = it)) },
                    scope.accounts.map { NessieOption(it.id, ledgerName(it)) })
            }
            LedgerSelect(session, "side", line.side, listOf("debit", "credit")) { update(line.copy(side = it)) }
            val title = session.ledger("amount", "currency" to currency)
            NessieFormField(title, isRequired = true) {
                NessieTextField(line.amount, { update(line.copy(amount = it)) }, title)
            }
            if (draft.lines.size > 2) NessieButton(session.ledger("removeLine"), {
                draft = draft.copy(lines = draft.lines.toMutableList().apply { removeAt(index) })
            })
        }
        NessieButton(session.ledger("addLine"), {
            draft = draft.copy(lines = draft.lines + LedgerLine(side = "credit"))
        }, enabled = draft.lines.size < 100, fullWidth = true)
        val command = draft.command(scope.data, source, matches)
        if (draft.lines.all { it.amount.isNotEmpty() && it.account.isNotEmpty() } &&
            draft.entries(scope.accounts.map { it.id }.toSet(), currency, source?.text("postingAmount")) == null) {
            NessieNotice(session.ledger("errors.unbalanced"), tone = NessieTone.Warning)
        }
        LedgerSave(scope, "post", command, valid)
    }
}

@Composable
private fun SourceEvidence(
    scope: LedgerScope, row: JSONObject, matches: List<JSONObject>, draft: LedgerPosting, update: (LedgerPosting) -> Unit,
) {
    val session = scope.session
    NessieNotice(listOf(row.text("label"), row.text("date"), financeAmount(row, session.copy.locale)).joinToString(" · "))
    row.optJSONObject("rate")?.let {
        NessieNotice(session.ledger("rate", "rate" to it.text("value"), "source" to it.text("source")))
    }
    NessieNotice(session.ledger("sourcePostingAmount", "amount" to row.text("postingAmount"),
        "currency" to scope.book.text("currency")))
    if (row.text("date") <= scope.book.text("closedThrough")) {
        NessieNotice(session.ledger("priorPeriodHelp"))
        FinanceDayInput(session, session.ledger("effectiveDate"), draft.date, { update(draft.copy(date = it)) })
        LedgerInput(session, "priorPeriodReason", draft.priorReason) { update(draft.copy(priorReason = it)) }
    }
    if (matches.isNotEmpty()) {
        NessieNotice(session.ledger("samePaymentHelp"))
        for (record in matches.filterNot { it.isNull("journalId") }) {
            NessieNotice(record.text("label") + " · " + session.ledger("posted"))
        }
        NessieFormField(session.ledger("samePayment"), isRequired = true) {
            val choices = matches.filter { it.isNull("journalId") }.map { NessieOption(it.obj("ref").id, it.text("label")) }
            NessieSelect(session.ledger("choose"), draft.alias, { update(draft.copy(alias = it)) },
                choices + NessieOption("separate", session.ledger("keepSeparate")))
        }
        if (draft.alias == "separate") LedgerInput(session, "reason", draft.separateReason) {
            update(draft.copy(separateReason = it))
        }
    }
}

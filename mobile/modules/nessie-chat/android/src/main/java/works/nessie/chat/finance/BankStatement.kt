package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class BankDecision(
    val name: String, val revision: Int, val date: String, val amount: String, val reason: String = "",
) {
    fun stale(item: JSONObject) = revision != item.optInt("revision") || when (name) {
        "close" -> !item.optBoolean("canClose")
        "reopen" -> !item.optBoolean("canReopen")
        else -> item.optBoolean("closed")
    }

    fun command(row: JSONObject): JSONObject? {
        val result = JSONObject().put("action", "statement" + name.replaceFirstChar { it.uppercaseChar() })
            .put("statementId", row.id).put("expectedRevision", revision)
        if (name != "close") {
            if (reason.trim().length !in 1..240) return null
            result.put("reason", reason.trim())
        }
        if (name == "correct") {
            val value = financeDecimal(amount, recordFinanceScales.getValue(row.text("currency")), signed = true) ?: return null
            result.put("endDate", date).put("closingAmount", value)
        }
        return result
    }
}

@Composable
internal fun BankStatement(scope: BankScope) {
    val session = scope.session
    val row = scope.row
    val item = row.obj("statement")
    var decision by remember { mutableStateOf<BankDecision?>(null) }
    val filename = item.text("filename")
    NessieSection(title = filename.ifEmpty { session.bank("pasted") }) {
        NessieValueRow(session.cashText("account"), row.text("account"))
        NessieValueRow(session.cashText("status"), session.bank(if (item.optBoolean("closed")) "closed" else "open"))
        NessieValueRow(session.bank("endDate"), financeDay(item.text("endDate"), scope.locale))
        for (key in listOf("closingAmount", "recordedBalance", "difference")) {
            NessieValueRow(session.bank(key), financeAmount(row, scope.locale, item.text(key)))
        }
        for (key in listOf("unmatched", "unmatchedEntries")) NessieValueRow(session.bank(key), item.optInt(key).toString())
        NessieNotice(session.bank("importedOn", "date" to session.copy.date(item.text("importedOn"))))
        if (filename.isNotEmpty()) FinanceDownload(session, session.bank("download"), "statement-" + item.id + ".csv",
            "cash/statements/" + item.id + "/original", scope.current)
        for (tab in listOf("unmatched", "matched")) FinanceLink(session.bank("statementLines.$tab"),
            scope.path(tab, statement = item.id), scope::open)
    }
    if (scope.write) NessieSection {
        @Composable fun action(name: String) {
            NessieButton(session.bank("action.$name"), {
                if (scope.current()) decision = BankDecision(name, item.getInt("revision"), item.text("endDate"),
                    item.text("closingAmount"))
            }, fullWidth = true)
        }
        val edit = decision
        when {
            edit != null -> BankDecisionEditor(scope, edit) { decision = it }
            item.optBoolean("closed") -> {
                if (item.optBoolean("canReopen")) action("reopen") else NessieNotice(session.bank("reopenOrder"))
            }
            else -> {
                if (item.optBoolean("canClose")) action("close") else NessieNotice(session.bank("finishConditions"))
                action("correct")
            }
        }
    }
    NessieSection(title = session.bank("history")) {
        val rows = item.rows("history")
        if (rows.isEmpty()) NessieNotice(session.bank("empty.history"))
        for (event in rows) {
            val prior = if (event.isNull("previousEndDate")) "" else financeDay(event.text("previousEndDate"), scope.locale) +
                " · " + financeAmount(row, scope.locale, event.text("previousClosingAmount")) + " → "
            val balance = financeAmount(row, scope.locale, event.text("closingAmount"))
            NessieListRow(session.bank(event.text("action")), subtitle = session.copy.date(event.text("at")))
            NessieValueRow(session.bank("closingAmount"), prior + financeDay(event.text("endDate"), scope.locale) + " · " + balance)
            NessieValueRow(session.bank("recordedBalance"), financeAmount(row, scope.locale, event.text("recordedBalance")))
            if (!event.isNull("reason")) NessieValueRow(session.bank("reason"), event.text("reason"))
        }
    }
}

@Composable
private fun BankDecisionEditor(scope: BankScope, edit: BankDecision, update: (BankDecision?) -> Unit) {
    val session = scope.session
    val title = session.bank("action." + edit.name)
    val statement = scope.row.obj("statement")
    FinanceUnsaved(edit.reason.isNotEmpty() || edit.name == "correct" &&
        (edit.date != statement.text("endDate") || edit.amount != statement.text("closingAmount")))
    NessieNotice(session.bank("actionHelp." + edit.name, "date" to financeDay(edit.date, scope.locale)), title = title)
    if (edit.stale(scope.row.obj("statement"))) NessieNotice(session.cashText("conflict"), tone = NessieTone.Warning)
    else {
        if (edit.name == "correct") {
            FinanceDayInput(session, session.bank("endDate"), edit.date, { update(edit.copy(date = it)) })
            NessieFormField(session.bank("closingAmount"), isRequired = true) {
                NessieTextField(edit.amount, { update(edit.copy(amount = it)) }, session.bank("closingAmount"))
            }
        }
        if (edit.name != "close") NessieFormField(session.bank("reason"), isRequired = true) {
            NessieTextField(edit.reason, { update(edit.copy(reason = it)) }, session.bank("reason"))
        }
        CashSave(session, title, edit.command(scope.row), scope.current) { scope.refresh() }
    }
    NessieButton(session.finance("cancel"), { update(null) })
}

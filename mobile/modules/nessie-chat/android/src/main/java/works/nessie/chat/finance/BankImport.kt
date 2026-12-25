package works.nessie.chat

import android.util.Base64
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class BankReview(val value: JSONObject, val source: JSONObject, val name: String)

@Composable
internal fun BankImport(scope: BankScope) {
    val session = scope.session
    val files = LocalFinanceFiles.current
    val actions = rememberActions()
    var account by remember { mutableStateOf<JSONObject?>(null) }
    var end by remember { mutableStateOf("") }
    var closing by remember { mutableStateOf("") }
    var paste by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var result by remember { mutableStateOf<BankReview?>(null) }
    val reviewed = result
    if (reviewed != null) {
        BankReviewPage(scope, reviewed) { result = null }
        return
    }
    val selected = account ?: scope.data.obj("selectedAccount")
    val code = selected.text("currency")
    val scale = recordFinanceScales[code]
    val value = scale?.let { financeDecimal(closing, it, signed = true) }
    val enabled = actions.busy == null && !files.busy
    val source = files.selection?.takeIf { it.mime == "text/csv" }
    val bytes = remember(paste, text, source) { if (paste) text.toByteArray() else source?.bytes }
    FinanceUnsaved(text.isNotEmpty() || end.isNotEmpty() || closing.isNotEmpty() || account != null ||
        files.selection != null)
    NessieSection(title = session.cashText("action.import")) {
        NessieNotice(session.bank("csvHelp"))
        if (paste) {
            NessieFormField(session.bank("paste"), isRequired = true) {
                NessieTextArea(text, { text = it }, session.bank("paste"), enabled = enabled)
            }
        } else {
            if (source != null) NessieValueRow(session.bank("file"), source.name)
            NessieButton(session.bank("useFile"), files.pickCsv, enabled = enabled)
        }
        NessieButton(session.bank(if (paste) "useFile" else "usePaste"), { paste = !paste; actions.clearError() }, enabled = enabled)
        if (bytes != null && bytes.size > 512 * 1024) NessieNotice(session.bank("fileType"), tone = NessieTone.Warning)
        if (scope.route.account == null) {
            CashRecordChoice(session, "account", "accounts", account, enabled, required = true) { account = it }
        } else NessieValueRow(session.cashText("account"), selected.text("title"))
        FinanceDayInput(session, session.bank("endDate"), end, { end = it }, enabled = enabled)
        val label = session.bank("closingAmount") + " " + code
        NessieFormField(label, isRequired = true) {
            NessieTextField(closing, { closing = it }, label, enabled = enabled)
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Warning) }
        NessieButton(session.bank("review"), {
            if (bytes != null && value != null && scope.current()) {
                val input = JSONObject().put("accountId", selected.id).put("endDate", end).put("closingAmount", value)
                    .put("filename", if (paste) JSONObject.NULL else source?.name)
                    .put("original", Base64.encodeToString(bytes, Base64.NO_WRAP))
                actions.submitRecovering("review", { session.finance(cashFailure(it)) }) {
                    val data = session.financeRead("cash/statements/review", input)
                    require(scope.current() && data.text("accountId") == selected.id && data.text("currency") == code &&
                        data.optJSONArray("issues") != null && data.optJSONArray("rows") != null)
                    result = BankReview(data, input, selected.text("title"))
                }
            }
        }, enabled = enabled && bytes != null && bytes.size in 1..512 * 1024 && end.isNotEmpty() && value != null,
            variant = NessieButtonVariant.Primary, fullWidth = true)
    }
}

@Composable
private fun BankReviewPage(scope: BankScope, review: BankReview, cancel: () -> Unit) {
    val session = scope.session
    val data = review.value
    val rows = data.rows("rows")
    val issues = data.rows("issues")
    val existing = data.text("existingId")
    val duplicates = rows.isNotEmpty() && rows.all { it.optBoolean("duplicate") }
    FinanceUnsaved(true)
    NessieSection(title = session.bank("review")) {
        NessieValueRow(session.cashText("account"), review.name)
        NessieValueRow(financeDay(review.source.text("endDate"), scope.locale),
            financeAmount(data, scope.locale, review.source.text("closingAmount")))
        NessieNotice(session.bank("reviewHelp"))
        when {
            issues.isNotEmpty() -> {
                var page by remember { mutableIntStateOf(1) }
                for (issue in issues.drop((page - 1) * 25).take(25)) {
                    val message = session.bank("issue." + issue.text("code"))
                    val label = if (issue.isNull("row")) message else session.bank("rowIssue",
                        "row" to issue.optInt("row"), "message" to message)
                    NessieNotice(label, tone = NessieTone.Warning)
                }
                NessiePager(page, page * 25 < issues.size, { page-- }, { page++ })
            }
            existing.isNotEmpty() -> {
                NessieNotice(session.bank("alreadyImported"))
                NessieButton(session.bank("viewStatement"), { scope.statement(existing) })
            }
            rows.isEmpty() -> NessieNotice(session.bank("emptyStatement"))
            duplicates -> NessieNotice(session.bank("noNewRows"))
        }
        NessieButton(session.finance("cancel"), cancel)
    }
    if (rows.isNotEmpty()) BankRows(session, data)
    if (issues.isEmpty() && existing.isEmpty() && !duplicates) NessieSection {
        val command = JSONObject().put("action", "statementImport").put("source", review.source)
        CashSave(session, session.bank("saveImport"), command, scope.current, saved = scope::statement)
    }
}

@Composable
internal fun BankRows(session: PageSession, data: JSONObject) {
    var page by remember { mutableIntStateOf(1) }
    val rows = data.rows("rows")
    NessieSection(title = session.bank("review")) {
        for (row in rows.drop((page - 1) * 25).take(25)) {
            val parts = listOf(session.bank("row") + " " + row.optInt("row"), financeDay(row.text("date"), session.copy.locale),
                row.text("externalId"), session.bank(if (row.optBoolean("duplicate")) "duplicate" else "new"))
            NessieListRow(row.text("description"), subtitle = parts.joinToString(" · "))
            NessieValueRow(session.cashText("amount"), financeAmount(data, session.copy.locale, row.text("amount")))
        }
        NessiePager(page, page * 25 < rows.size, { page-- }, { page++ })
    }
}

package works.nessie.chat

import android.util.Base64
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

@Composable
internal fun PayrollImport(scope: PayrollScope) {
    val session = scope.session
    val uri = session.uri
    val target = PayrollTarget(scope.run.id, uri.getQueryParameter("kind") == "hours")
    val receipt = uri.getQueryParameter("import") != null
    val history = uri.getQueryParameter("view") == "history"
    when {
        receipt || history -> {
            NessieSection {
                if (target.people) {
                    val path = target.route + if (receipt) "?view=history" else ""
                    NessieListRow(session.importLabel(if (receipt) "history" else "people"),
                        accessory = NessieRowAccessory.Chevron, onClick = { scope.open(path) })
                } else scope.Link("period", scope.runPath)
            }
            PayrollImportHistory(scope, target.hours)
        }
        scope.book.allows(if (target.people) "employee" else "entry") -> PayrollImportFlow(scope, target)
        else -> NessieNotice(scope.label("denied"))
    }
}

private class PayrollImportState {
    var selected by mutableStateOf("")
    var paste by mutableStateOf("")
    var source = JSONObject()
    var employerId = ""
    var duplicate by mutableStateOf<JSONObject?>(null)
    var input by mutableStateOf<PayrollColumns?>(null)
    var preview by mutableStateOf<JSONObject?>(null)
    var token by mutableStateOf("")
    var key = ""

    fun back() {
        if (preview == null) input = null else preview = null
        token = ""
    }

    suspend fun inspect(scope: PayrollScope, target: PayrollTarget, file: ReceiptSource?, employer: String) {
        val bytes = file?.bytes ?: paste.toByteArray()
        require(bytes.size in 1..262144)
        source = JSONObject().put("name", file?.name ?: "clipboard.tsv").put("bytes", Base64.encodeToString(bytes, Base64.NO_WRAP))
        employerId = if (target.people) employer else ""
        val body = JSONObject().put("source", source)
        if (target.people) body.put("employerId", employerId)
        val result = scope.session.post(target.path + "/inspect", body)
        if (!scope.current()) return
        duplicate = result.optJSONObject("duplicate")
        if (duplicate == null) {
            input = PayrollColumns(result, target)
            key = UUID.randomUUID().toString()
            preview = null
            token = ""
        }
    }

    private fun body() = JSONObject().put("source", source).put("choices", requireNotNull(input).choices(employerId))

    suspend fun checkRows(scope: PayrollScope, target: PayrollTarget) {
        val result = scope.session.post(target.path + "/check", body())
        require(result.rows("rows").size == result.getJSONArray("rows").length() && result.rows("rows").all { it.getInt("row") in 2..202 })
        result.getJSONArray("totals")
        require(result.isNull("token") || result.text("token").matches(Regex("[a-f0-9]{64}")))
        if (scope.current()) {
            preview = result
            token = result.text("token")
        }
    }

    suspend fun applyRows(scope: PayrollScope, target: PayrollTarget, files: FinanceFiles) {
        require(token.isNotEmpty() && token == preview?.text("token"))
        val receipt = scope.session.post(target.path + "/apply", body().put("key", key).put("token", token))
        require(receipt.text("key") == key && receipt.id == key)
        if (scope.current()) {
            files.selection = null
            scope.open(target.receipt(key))
        }
    }
}

@Composable
private fun PayrollImportFlow(scope: PayrollScope, target: PayrollTarget) {
    val session = scope.session
    val files = LocalFinanceFiles.current
    val form = remember { PayrollImportState() }
    val actions = scope.actions
    val busy = !scope.ready || files.busy
    val input = form.input
    val preview = form.preview
    val map = preview == null
    FinanceUnsaved(form.paste.isNotEmpty() || files.selection != null || input != null)
    fun perform(failure: String, work: suspend () -> Unit) {
        if (!busy && scope.current()) actions.submitRecovering("import", { session.importLabel(failure) }, work)
    }
    NessieSection(title = session.importLabel(target.title)) {
        if (input != null) {
            NessieButton(session.importLabel(if (map) "choose" else "map"), form::back, enabled = !busy)
        } else if (target.people) {
            NessieListRow(session.importLabel("history"), accessory = NessieRowAccessory.Chevron,
                onClick = { if (!busy) scope.open(target.route + "?view=history") })
        }
    }
    if (input == null) {
        val employers = scope.book.employers
        val employer = employers.singleOrNull()?.id ?: form.selected
        if (target.people) NessieSection {
            PayrollEmployer(scope, form.selected) { form.selected = it; form.duplicate = null }
        }
        if (!target.people || employers.isNotEmpty()) NessieSection(title = session.importLabel("choose")) {
            NessieNotice(session.importLabel("limits"))
            val file = files.selection
            LaunchedEffect(file) { form.duplicate = null }
            if (file != null) {
                NessieValueRow(session.importLabel("file"), file.name)
                NessieButton(scope.label("remove"), { files.selection = null }, enabled = !busy)
            } else {
                NessieButton(session.importLabel("file"), { files.pickPayroll() }, enabled = !busy)
                val title = session.importLabel("paste")
                NessieFormField(title) {
                    NessieTextArea(form.paste, { form.paste = it; form.duplicate = null }, title, enabled = !busy)
                }
            }
            NessieButton(session.importLabel("map"), {
                perform("readError") { form.inspect(scope, target, file, employer) }
            }, enabled = !busy && (file != null || form.paste.isNotEmpty()) && (!target.people || employer.isNotEmpty()),
                variant = NessieButtonVariant.Primary)
            form.duplicate?.let { duplicate ->
                NessieNotice(session.importLabel("duplicate", "date" to session.copy.date(duplicate.text("date"))))
                NessieListRow(session.importLabel("open"), accessory = NessieRowAccessory.Chevron,
                    onClick = { if (!busy) scope.open(target.receipt(duplicate.id)) })
            }
        }
    } else {
        NessieSection(title = session.importLabel(if (map) "map" else "check")) {
            NessieValueRow(session.importLabel("file"), form.source.text("name"))
        }
        if (preview == null) PayrollMap(session, target, input, !busy)
        else PayrollImportRows(scope, target, input, preview, !busy) { form.token = "" }
        NessieSection {
            if (form.token.isEmpty()) {
                NessieButton(session.importLabel(if (map) "check" else "recheck"), {
                    perform("mapError") { form.checkRows(scope, target) }
                }, enabled = !busy, variant = NessieButtonVariant.Primary)
            } else {
                NessieButton(session.importLabel("apply"), {
                    perform("failure") { form.applyRows(scope, target, files) }
                }, enabled = !busy, variant = NessieButtonVariant.Primary)
            }
            actions.error?.let { NessieNotice(it) }
        }
    }
}

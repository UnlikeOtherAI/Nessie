package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

private data class PayrollLine(
    val kind: String = "earning", val label: String = "", val amount: String = "", val id: UUID = UUID.randomUUID(),
)

@Composable
internal fun PayrollEntryForm(scope: PayrollScope, person: String, entry: JSONObject?, reviewed: JSONObject?, close: () -> Unit) {
    val version = remember { scope.runVersion }
    val review = remember { reviewed }
    val kinds = listOf("earning", "deduction", "employerLiability")
    val currency = scope.run.text("currency")
    val scale = recordFinanceScales[currency]
    var confirmed by remember { mutableStateOf(false) }
    var source by remember {
        mutableStateOf(if (entry?.obj("source")?.text("kind") == "staff_entered") entry.text("sourceReference") else "")
    }
    val lines = remember {
        val rows = entry?.rows("lines").orEmpty().map { PayrollLine(it.text("kind"), it.text("label"), it.text("amount")) }
        rows.ifEmpty { listOf(PayrollLine()) }.toMutableStateList()
    }
    val typed = listOf(source) + lines.flatMap { listOf(it.kind, it.label, it.amount) }
    val start = remember { typed }
    FinanceUnsaved(confirmed || typed != start)
    val ready = scope.ready && scope.runVersion == version
    val valid = ready && (review == null || confirmed) && validSetupText(source, 250) && lines.size in 1..128 &&
        scale != null && lines.all { it.kind in kinds && validSetupText(it.label) && financeDecimal(it.amount, scale, true) != null }
    NessieNotice(scope.label(if (scope.correction) "adjustmentHelp" else "manualHelp"))
    lines.forEachIndexed { index, row ->
        key(row.id) {
            NessieSection {
                scope.PaySelect("kind", row.kind, kinds.map { NessieOption(it, scope.label(it)) }) { lines[index] = row.copy(kind = it) }
                scope.PayField("item", row.label) { lines[index] = row.copy(label = it) }
                val label = scope.label("amount") + " ($currency)"
                NessieFormField(label, isRequired = true) {
                    NessieTextField(row.amount, { lines[index] = row.copy(amount = it) }, label, enabled = ready)
                }
                if (lines.size > 1) NessieButton(scope.label("remove"), { lines.removeAt(index) }, enabled = ready)
            }
        }
    }
    NessieSection {
        NessieButton(scope.label("addLine"), { lines.add(PayrollLine()) }, enabled = ready && lines.size < 128)
        val items = scope.run.rows("regularItems")
        if (items.isNotEmpty()) {
            val options = items.mapIndexed { i, item ->
                NessieOption(i.toString(), item.text("name") + " · " + scope.label(item.text("kind")))
            }
            val label = scope.label("regularItem")
            NessieFormField(label) {
                NessieSelect(label, "", { input ->
                    val item = input.toIntOrNull()?.let { items.getOrNull(it) }
                    if (item != null && lines.size < 128) {
                        val row = PayrollLine(item.text("kind"), item.text("name"))
                        if (lines.size == 1 && lines.first().label.isEmpty() && lines.first().amount.isEmpty()) lines[0] = row
                        else lines.add(row)
                    }
                }, listOf(NessieOption("", scope.label("choose"))) + options, enabled = ready && lines.size < 128)
            }
        }
        if (review != null) NessieSwitchRow(scope.label("confirmRemaining"), confirmed, { if (ready) confirmed = it }, isBusy = !scope.ready)
        scope.PayField("source", source) { source = it }
        if (scope.runVersion != version) NessieNotice(scope.label("changed"))
        NessieButton(scope.label("saveAmounts"), {
            if (valid) {
                val rows = JSONArray(lines.map {
                    JSONObject().put("kind", it.kind).put("label", it.label.trim()).put("amount", financeDecimal(it.amount, scale, true))
                })
                val command = scope.target("entry").put("employeeId", person).put("lines", rows).put("sourceReference", source.trim())
                if (review != null) command.put("reviewedPay", review)
                scope.save(command) { close() }
            }
        }, enabled = valid, variant = NessieButtonVariant.Primary)
        NessieButton(scope.label("cancel"), close, enabled = scope.ready)
    }
}

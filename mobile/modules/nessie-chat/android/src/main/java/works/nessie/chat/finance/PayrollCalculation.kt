package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

private val payResults = listOf("gross", "incomeTax", "employeeContributions", "employerContributions", "net", "employerCost")

@Composable
internal fun PayrollCalculation(scope: PayrollScope, person: String) {
    val actions = rememberActions()
    val session = scope.session
    val path = "$FINANCE_API/payroll/runs/" + scope.run.id + "/people/$person/calculation/"
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    var version by remember { mutableIntStateOf(0) }
    var key by remember { mutableStateOf("") }
    val ready = scope.ready && actions.busy == null && scope.book.allows("entry") && scope.draft
    fun perform(apply: Boolean) {
        if (!ready || !scope.current()) return
        actions.submitRecovering("calculation", { scope.label(payrollFailure(it)) }) {
            val body = JSONObject().put("expectedVersion", scope.runVersion)
            if (apply) {
                val data = requireNotNull(preview)
                check(scope.runVersion == version && data.text("status") == "calculated")
                val receipt = session.post(path + "apply", body.put("key", key).put("previewToken", data.getString("previewToken")))
                require(receipt.text("key") == key && financeId(receipt.id))
                if (scope.current()) scope.refresh()
            } else {
                preview = null
                val data = session.post(path + "preview", body)
                when (data.text("status")) {
                    "unsupported" -> require(data.text("reason").isNotEmpty())
                    "calculated" -> {
                        require(data.text("currency") == scope.run.text("currency") && data.text("policyVersion").isNotEmpty())
                        require(data.text("previewToken").matches(Regex("[a-f0-9]{64}")))
                        payResults.forEach { payrollAmount(data.getString(it)) }
                    }
                    else -> error("Unknown calculation status")
                }
                if (scope.current()) {
                    version = scope.runVersion
                    key = UUID.randomUUID().toString()
                    preview = data
                }
            }
        }
    }
    NessieSection(title = scope.label("calculate")) {
        NessieButton(scope.label("preview"), { perform(false) }, enabled = ready)
        actions.error?.let { NessieNotice(it) }
        val data = preview
        when {
            data == null -> Unit
            version != scope.runVersion -> NessieNotice(scope.label("changed"))
            data.text("status") == "unsupported" -> UnsupportedCalculation(scope, person, data)
            else -> {
                NessieNotice(session.payroll("rules", "version" to data.text("policyVersion")))
                for (field in payResults) NessieValueRow(scope.label(field), scope.money(data.text(field)))
                NessieButton(scope.label("apply"), { perform(true) }, enabled = ready, variant = NessieButtonVariant.Primary)
            }
        }
    }
}

@Composable
private fun UnsupportedCalculation(scope: PayrollScope, person: String, data: JSONObject) {
    val worker = scope.book.people.find { it.id == person }
    val country = worker?.rows("terms")?.find {
        !it.optBoolean("superseded") && it.text("effectiveOn") <= scope.run.text("endOn")
    }?.text("country").orEmpty()
    val reason = data.text("reason")
    val name = "payrollPolicy.refusals." + (payrollRefusals[reason] ?: reason)
    val label = scope.session.finance(name)
    NessieNotice(if (label == name) scope.session.finance("payrollPolicy.refusals.unsupported_profile") else label)
    val missing = data.cardStrings("missingFields")
    for (field in missing) {
        val key = "payrollPolicy.fields.$country.$field.label"
        scope.session.finance(key).takeUnless { it == key }?.let { NessieNotice(it) }
    }
    NessieNotice(scope.label(if (missing.isEmpty()) "manualCountry" else "missingFacts"))
}

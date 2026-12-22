package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal const val SAMPLE_FINANCE_LEDGER = "090f7322-94d8-4678-b90b-063ac1e03cd7"
internal const val SAMPLE_PREPARATION = "1202bc65-43c0-405c-81b1-f3cac6173aa9"
internal const val SAMPLE_ISSUER = "1445e65b-edcc-43b2-a9d1-9f8ca11d68c4"
internal const val SAMPLE_INVOICE_SERIES = "09480930-258b-4b74-b28a-b2ab60d4ffcf"

internal class ExampleCommercial(private val drafts: Map<String, JSONObject>) {
    val preparation = ExamplePreparation()
    private val receipts = mutableMapOf<String, JSONObject>()
    private val reference = JSONObject().put("issuerId", SAMPLE_ISSUER).put("teamId", SAMPLE_FINANCE_TEAM)
        .put("organizationId", SAMPLE_FINANCE_ORG).put("configurationVersion", 1)
    private val issuer = JSONObject().put("configuration", JSONObject().put("reference", reference)
        .put("business", JSONObject().put("legalName", "Maple Studio")).put("issuingCountryCode", "GB").put("defaultCurrencyCode", "GBP"))
        .put("commercialProfile", JSONObject().put("legalForm", "uk_plc").put("issuerEstablishedCountryCode", "GB"))
    private val issued = ExampleIssued(drafts.getValue(SAMPLE_DRAFT), issuer.obj("configuration"))
    private val series = JSONObject().put("id", SAMPLE_INVOICE_SERIES).put("kind", "invoice").put("prefix", "INV-")
        .put("ledgerId", SAMPLE_FINANCE_LEDGER).put("issuerId", SAMPLE_ISSUER)
        .put("firstNumber", "1000").put("nextNumber", "1043")
    private val maple = ExampleIssuer(SAMPLE_FINANCE_LEDGER, issuer, JSONArray().put(series))
    private val cedar = ExampleIssuer(null, null, JSONArray())
    fun business(uri: Uri) = if (uri.getQueryParameter("entityId") == NEW_ISSUER_ENTITY) cedar else maple

    @Synchronized
    fun answer(path: String, body: String?, data: JSONObject): String {
        val uri = Uri.parse(path)
        val route = requireNotNull(uri.path).substringAfter("/native/")
        val result: Any = when {
            route == "context" -> {
                val entity = uri.getQueryParameter("entityId") ?: "47a557e7-e55f-40e8-9744-851f96676f1d"
                val actions = JSONArray()
                actions.put(JSONObject().put("resourceType", "finance_issuer").put("action", "view"))
                actions.put(JSONObject().put("resourceType", "finance_issuer").put("action", "admin"))
                actions.put(JSONObject().put("resourceType", "finance_settlement").put("action", "view"))
                actions.put(JSONObject().put("resourceType", "finance_credit").put("action", "view"))
                for (action in listOf("view", "create", "edit")) {
                    actions.put(JSONObject().put("resourceType", "finance_invoice").put("action", action))
                }
                data.put("contractVersion", 1).put("effects", "unavailable").put("customerAvailability", "not_asserted")
                    .put("entity", JSONObject().put("id", entity)).put("ledger", business(uri).ledgerValue)
                    .put("admittedActions", actions)
            }
            route == "settlements/capabilities" -> data.put("ledgerId", SAMPLE_FINANCE_LEDGER).put("actions",
                JSONArray(PaymentOperation.entries.map { it.action }))
            route == "settlements/proposals" || route == "allocations/proposals" -> JSONArray()
            route == "settlements/review" || PaymentOperation.entries.any { it.endpoint == route } ->
                issued.payments.write(route, JSONObject(requireNotNull(body)), receipts)
            route == "issuer" || route == "series" -> business(uri).answer(uri, body, receipts)
            route == "issuer/proposals" -> JSONArray()
            route in setOf("document-proposals", "document-evidence-proposals", "debt-adjustments/proposals") || route.endsWith("/email/proposals") -> JSONArray()
            route == "preparations" || route.startsWith("preparations/") || route.startsWith("artifacts/") ||
                route.startsWith("legal/") -> preparation.answer(path, body)
            route.startsWith("drafts/") && route.endsWith("/revision") -> {
                val id = route.split('/')[1]
                JSONObject().put("ledgerId", SAMPLE_FINANCE_LEDGER).put("draftId", id).put("draftHash", "a".repeat(64))
                    .put("revision", drafts.getValue(id).getLong("revision"))
            }
            route == "invoices/review" || route == "invoices/prepare" -> {
                val command = JSONObject(requireNotNull(body))
                check(command.text("ledgerId") == SAMPLE_FINANCE_LEDGER && command.text("seriesId") == SAMPLE_INVOICE_SERIES)
                val draft = drafts.getValue(command.text("draftId"))
                check(command.getLong("expectedDraftRevision") == draft.getLong("revision") && command.text("expectedDraftHash") == "a".repeat(64))
                val hash = FinanceCommitment.hash("invoice.prepare", command)
                if (route == "invoices/review") {
                    JSONObject().put("kind", "reviewed_saved_intent").put("command", command).put("inputHash", hash)
                        .put("issuer", issuer).put("series", series).put("draft", draft.obj("content"))
                        .put("calculation", draft.getJSONObject("preview")).put("countryEvaluation", "requires_native_operation")
                        .put("customerAvailability", "not_evidenced").put("issueReadiness", "unavailable")
                } else {
                    val key = command.text("key")
                    check(key !in receipts)
                    preparation.command = command
                    receipts[key] = JSONObject().put("id", "cfa2714a-7b21-470c-a55f-c391a13626f9").put("contractVersion", 1)
                        .put("ledgerId", SAMPLE_FINANCE_LEDGER).put("outcome", "committed").put("key", key)
                        .put("action", "invoice.prepare").put("resultId", SAMPLE_PREPARATION).put("inputHash", hash)
                    throw PageFailure("HTTP_503")
                }
            }
            route.startsWith("operations/") -> JSONObject().put("customerAvailability", "not_asserted")
                .put("receipt", receipts[uri.lastPathSegment] ?: JSONObject.NULL)
            else -> issued.answer(uri, route, body)
        }
        return JSONObject().put("data", result).toString()
    }
}

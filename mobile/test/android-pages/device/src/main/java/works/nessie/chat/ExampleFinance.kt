package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Date

/** Offline receipts for phone and tablet checks. Every decision must use the displayed revision. */
internal class ExampleFinance {
    private val identifier = "47a557e7-e55f-40e8-9744-851f96676f1d"
    private var state = "sent"
    private var reason: String? = null
    private var revision = 1
    private val until = wireTime(Date(System.currentTimeMillis() + 300_000))
    private var request: JSONObject? = null
    private val period get() = JSONObject().put("id", identifier).put("startOn", "2026-11-01")
        .put("endOn", "2026-11-30").put("payOn", "2026-11-30").put("adjustment", false)

    fun answer(path: String, body: String?): String? {
        if (!path.startsWith("$FINANCE_API/")) return null
        val data = JSONObject().put("organizationId", "org").put("teamId", "team")
        when (path.substringBefore('?').removePrefix("$FINANCE_API/")) {
            "terms/status" -> {
                val digest = "a".repeat(64)
                val document = JSONObject().put("language", path.substringAfter("locale=")).put("version", "1")
                    .put("contentSha256", digest).put("effectiveDate", "2026-12-21").put("topSummary", "Sample")
                    .put("clauses", JSONArray().put(JSONObject().put("id", "one").put("heading", "One").put("body", "Sample")))
                data.put("accepted", true).put("acceptedVersion", "1").put("currentVersion", "1")
                    .put("termsContentSha256", digest).put("document", document)
            }
            OWN_RECEIPTS, EXPENSE_REVIEW -> {
                val facts = JSONObject().put("label", "Rail to Leeds").put("date", "2026-12-19")
                    .put("merchant", "Station").put("paidBy", "employee")
                    .put("money", JSONObject().put("currency", "GBP").put("amount", "42.60"))
                val row = JSONObject().put("id", identifier).put("filename", "rail.pdf").put("facts", facts)
                    .put("state", state).put("revision", revision).put("reason", reason)
                data.put("rows", JSONArray().put(row)).put("more", false)
            }
            "$EXPENSE_REVIEW/$identifier" -> {
                val decision = JSONObject(checkNotNull(body))
                check(state == "sent" && decision.getInt("revision") == revision)
                reason = decision.opt("reason") as? String
                state = if (reason == null) "accepted" else "returned"
                revision++
            }
            "me/payslips" -> data.put("available", true).put("verifiedUntil", until)
                .put("rows", JSONArray().put(period))
            "me/payslips/$identifier/detail" -> {
                val line = JSONObject().put("kind", "deduction").put("label", "Pension").put("amount", "100.00")
                val view = period.put("currency", "GBP").put("basis", "staff_entered").put("employeeNumber", "32")
                    .put("jobTitle", "Designer").put("employer", "Maple Studio").put("gross", "3400.00")
                    .put("net", "3300.00").put("lines", JSONArray().put(line))
                data.put("verifiedUntil", until).put("view", view)
            }
            "me/details" -> {
                val term = JSONObject().put("effectiveOn", "2026-01-01").put("jobTitle", "Designer")
                    .put("basePay", "3400.00").put("currency", "GBP").put("frequency", "monthly").put("country", "GB")
                val rows = JSONArray()
                request?.let { rows.put(it) }
                val job = JSONObject().put("id", identifier).put("employeeNumber", "32").put("term", term)
                    .put("employer", "Maple Studio").put("tax", JSONArray()).put("requests", rows)
                data.put("available", true).put("verifiedUntil", until).put("employments", JSONArray().put(job))
            }
            "me/details/requests" -> {
                val correction = JSONObject(checkNotNull(body))
                check(correction.getString("employeeId") == identifier && financeId(correction.getString("key")))
                request = correction.put("id", identifier).put("requestedAt", wireTime(Date()))
            }
            "me/details/requests/$identifier/$identifier/withdraw" ->
                checkNotNull(request).put("decision", "withdrawn").put("resolvedAt", wireTime(Date()))
            "me/time" -> data.put("own", true).put("periods", JSONArray())
            else -> throw PageFailure("HTTP_404")
        }
        return JSONObject().put("data", data).toString()
    }
}

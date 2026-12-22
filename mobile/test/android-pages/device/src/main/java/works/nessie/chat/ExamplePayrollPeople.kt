package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal const val SAMPLE_PERSON = "47a557e7-e55f-40e8-9744-851f96676f1d"
internal const val SAMPLE_TERM = "443d0810-3bb9-4fde-b948-8e6a94b7b3d8"
internal const val SAMPLE_PERIOD = "295dfa15-e661-4577-b08e-008070fd11fc"

internal class ExamplePayrollPeople {
    private val terms = mutableListOf(JSONObject().put("id", SAMPLE_TERM).put("effectiveOn", "2026-01-01")
        .put("jobTitle", "Designer").put("country", "GB").put("currency", "GBP")
        .put("basePay", "2300.00").put("frequency", "monthly"))
    private val person = JSONObject().put("id", SAMPLE_PERSON).put("employerId", SAMPLE_PERSON)
        .put("employeeNumber", "32").put("payslipName", "Alex Lane").put("uoaSubject", "alex")
    private val request = JSONObject().put("id", SAMPLE_TERM).put("employeeId", SAMPLE_PERSON)
        .put("employeeNumber", "32").put("category", "tax").put("correction", "Please check my NI category.")
        .put("requestedAt", "2026-11-03T14:30:00.000Z").put("effectiveOn", "2026-11-01")
    private val people = mutableListOf(person)
    private val commands = JSONArray(listOf("employee", "member", "payslipName", "terms", "prepareTermCorrection",
        "period", "entry", "participation", "approve", "finalize", "correct", "markPaid", "undoPayment"))
    private val employer = JSONObject().put("id", SAMPLE_PERSON).put("legalName", "Maple Studio").put("country", "GB")
        .put("departments", JSONArray().put(JSONObject().put("id", SAMPLE_TERM).put("name", "Operations")))
    private val period = JSONObject().put("id", SAMPLE_PERIOD).put("startOn", "2026-11-01").put("endOn", "2026-11-30")
        .put("payOn", "2026-11-30").put("status", "finalized").put("version", 3).put("currency", "GBP")
    private val runs = ExamplePayrollRuns(period)
    val timePeriod get() = runs.timePeriod
    private var revision = "a".repeat(64)
    private val values = JSONObject().put("nicCategory", "A")
    private val evidence = JSONObject()

    fun answer(path: String, body: String?, data: JSONObject): String? {
        val uri = Uri.parse(path)
        val route = uri.path.orEmpty().removePrefix("$FINANCE_API/")
        runs.read(uri, body)?.let { return it }
        val result = when {
            route == "/api/v1/identity/team/members" && uri.getQueryParameter("status") == "ACTIVE" -> {
                val rows = JSONArray().put(JSONObject().put("uoaSub", "alex").put("displayName", "Alex Lane"))
                    .put(JSONObject().put("uoaSub", "robin").put("displayName", "Robin Fox"))
                return JSONObject().put("data", JSONObject().put("items", rows))
                    .put("meta", JSONObject().put("hasMore", false)).toString()
            }
            route == "payroll/access" || route == "payroll" -> {
                person.put("terms", JSONArray(terms))
                data.put("canExportPapers", true).put("peopleVisible", true).put("runsVisible", true)
                    .put("allowedCommands", commands).put("actions", JSONArray(listOf("view", "create", "edit", "approve", "export"))).put("filing", "unsupported")
                    .put("payment", "recorded").put("employees", JSONArray(people)).put("employers", JSONArray().put(employer))
                    .put("periods", runs.list)
            }
            route == "payroll/commands" -> command(JSONObject(requireNotNull(body)))
            route == "payroll/detail-requests" -> {
                val rows = JSONArray()
                if (uri.getQueryParameter("employeeId") in listOf(null, SAMPLE_PERSON)) rows.put(request)
                data.put("requests", rows).put("more", false)
            }
            route == "payroll/detail-requests/$SAMPLE_PERSON/$SAMPLE_TERM" -> {
                val form = JSONObject(requireNotNull(body))
                request.put("decision", form.getString("decision")).put("declineReason", form.opt("reason"))
            }
            route == "payroll/people/$SAMPLE_PERSON/country-facts" -> facts(uri, body)
            route.startsWith("payroll/people/") && route.endsWith("/impact") -> {
                val id = uri.pathSegments[5]
                val effective = uri.getQueryParameter("effectiveOn")
                val rows = JSONArray()
                if (id == SAMPLE_PERSON && (effective == null || effective <= period.text("endOn"))) rows.put(period)
                val impact = JSONObject().put("employeeId", id).put("periods", rows)
                if (uri.pathSegments.size == 9) impact.put("termId", uri.pathSegments[7]) else impact.put("effectiveOn", effective)
            }
            else -> return null
        }
        return JSONObject().put("data", result).toString()
    }

    private fun facts(uri: Uri, body: String?): JSONObject {
        if (body != null) {
            val input = JSONObject(body)
            check(input.getString("expectedRevision") == revision)
            val edits = input.getJSONObject("values")
            for (name in edits.keys()) {
                values.put(name, edits.get(name))
                evidence.put(name, JSONObject().put("source", input.getString("source"))
                    .put("effectiveFrom", input.getString("effectiveFrom")))
            }
            revision = UUID.randomUUID().toString().replace("-", "").repeat(2)
            return JSONObject().put("revision", revision)
        }
        val field = JSONObject().put("key", "nicCategory").put("kind", "string").put("required", true)
            .put("options", JSONArray(listOf("A", "B", "C")))
        return JSONObject().put("country", "GB").put("policyVersion", "2026.1").put("values", values)
            .put("asOf", uri.getQueryParameter("asOf")).put("revision", revision)
            .put("fields", JSONArray().put(field)).put("evidence", evidence)
    }

    private fun command(input: JSONObject): JSONObject {
        val command = input.getJSONObject("command")
        var result = UUID.randomUUID().toString()
        when (val action = command.getString("action")) {
            "employee" -> people.add(command.put("id", result).put("terms", JSONArray()))
            "member", "payslipName" -> {
                val target = people.single { it.id == command.getString("employeeId") }
                val field = if (action == "member") "uoaSubject" else "payslipName"
                check(command.get(if (action == "member") "expectedSubject" else "expectedName") == (target.opt(field) ?: JSONObject.NULL))
                target.put(field, command.get(field))
                result = target.id
            }
            "terms" -> {
                val target = people.single { it.id == command.getString("employeeId") }
                if (target === person) {
                    terms.find { it.id == command.text("replacesTermId") }?.put("superseded", true)
                    terms.add(0, command.put("id", result))
                } else target.getJSONArray("terms").put(command.put("id", result))
            }
            else -> result = runs.command(command, result)
        }
        return JSONObject().put("key", input.getString("key")).put("id", result)
    }
}

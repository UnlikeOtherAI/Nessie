package works.nessie.chat

import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Local setup history, including an employer whose next pay cycle isn't in force yet. */
internal class ExamplePayrollSetup(first: String) {
    private val receipts = mutableMapOf<String, JSONObject>()
    private val employers = mutableListOf<JSONObject>()
    private val versions = JSONArray()
    private var revision = 1
    private var settings = JSONObject().put("secondApprover", true).put("differencePercent", 10)
        .put("regularItems", JSONArray().put(JSONObject().put("name", "Travel").put("kind", "earning")))

    init {
        val details = JSONObject().put("legalName", "Maple Studio").put("registration", "MAP-9")
            .put("provider", "Payroll office").put("frequency", "monthly").put("payDay", 28)
            .put("monthOffset", 0).put("weekend", "previous").put("bankFormat", "")
        val future = JSONObject(details.toString()).put("payDay", 25)
        val history = JSONArray().put(version(2, "2027-01-01", future)).put(version(1, "2026-01-01", details))
        val departments = JSONArray().put(department("Design", "D01", 2)).put(department("Operations", "OP", 0))
        employers.add(employer(first, "GB", 2, history).put("people", 2).put("departments", departments))
    }

    private fun id() = UUID.randomUUID().toString()
    private fun version(number: Int, date: String, details: JSONObject) =
        JSONObject().put("revision", number).put("effectiveOn", date).put("details", details)
    private fun employer(id: String, country: String, revision: Int, history: JSONArray) = JSONObject().put("id", id)
        .put("country", country).put("revision", revision).put("versions", history).put("people", 0).put("departments", JSONArray())
    private fun department(name: String, code: String, people: Int) =
        JSONObject().put("id", id()).put("name", name).put("costCode", code).put("people", people)

    @Synchronized
    fun answer(body: String?, data: JSONObject): String {
        val result = if (body == null) {
            data.put("today", "2026-12-04").put("canEdit", true).put("settings", settings).put("revision", revision)
                .put("versions", versions).put("employers", JSONArray(employers))
        } else {
            val request = JSONObject(body)
            val key = request.getString("key")
            require(financeId(key))
            receipts.getOrPut(key) {
                val input = request.getJSONObject("command")
                val affected = when (input.getString("action")) {
                    "department", "archiveDepartment" -> departments(input)
                    "employer", "details" -> details(input)
                    "settings" -> {
                        if (input.getInt("expectedRevision") != revision) throw PageFailure("HTTP_409")
                        val next = input.getJSONObject("settings")
                        require(next.getInt("differencePercent") in 0..100 && next.getJSONArray("regularItems").length() <= 100)
                        revision++
                        settings = next
                        versions.put(JSONObject().put("revision", revision).put("settings", next)
                            .put("effectiveOn", input.getString("effectiveOn")))
                        id()
                    }
                    else -> error("unknown command")
                }
                JSONObject().put("id", affected).put("key", key)
            }
        }
        return JSONObject().put("data", result).toString()
    }

    private fun details(input: JSONObject): String {
        val value = input.getJSONObject("details")
        val date = input.getString("effectiveOn")
        if (value.text("frequency") == "weekly") require(value.getInt("payDay") in 1..7 && value.getInt("monthOffset") == 0)
        if (input.text("action") == "employer") {
            val id = id()
            employers.add(employer(id, input.getString("country"), 1, JSONArray().put(version(1, date, value))))
            return id
        }
        val row = employers.single { it.id == input.getString("employerId") }
        val current = row.getInt("revision")
        if (input.getInt("expectedRevision") != current) throw PageFailure("HTTP_409")
        row.getJSONArray("versions").put(version(current + 1, date, value))
        row.put("revision", current + 1)
        return row.id
    }

    private fun departments(input: JSONObject): String {
        if (input.text("action") == "department") {
            val row = employers.single { it.id == input.getString("employerId") }
            val added = department(input.getString("name"), input.getString("costCode"), 0)
            row.getJSONArray("departments").put(added)
            return added.id
        }
        val id = input.getString("departmentId")
        val employer = employers.single { row -> row.rows("departments").any { it.id == id } }
        val rows = employer.rows("departments")
        val people = rows.single { it.id == id }.getInt("people")
        if (people > 0) {
            val destination = rows.single { it.id != id && it.id == input.getString("replacementId") }
            destination.put("people", destination.getInt("people") + people)
        }
        employer.put("departments", JSONArray(rows.filter { it.id != id }))
        return id
    }
}

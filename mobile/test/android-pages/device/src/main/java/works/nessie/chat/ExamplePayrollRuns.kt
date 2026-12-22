package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal const val SAMPLE_DRAFT_RUN = "0e4788e0-9704-418f-892b-abc3cd028115"
internal const val SAMPLE_PAYSLIP = "4db01446-ff35-4633-9406-20087b6adf44"

/** Offline runs reject writes using a superseded run, preview or payment version. */
internal class ExamplePayrollRuns(private val finished: JSONObject) {
    private val draft = JSONObject().put("id", SAMPLE_DRAFT_RUN).put("startOn", "2026-12-01").put("endOn", "2026-12-31")
        .put("payOn", "2026-12-24").put("taxPayOn", "2026-12-28").put("status", "draft").put("version", 1)
        .put("currency", "GBP").put("employerId", SAMPLE_PERSON)
    private val periods = mutableListOf(draft, finished.put("employerId", SAMPLE_PERSON))
    val list get() = JSONArray(periods)
    val timePeriod get() = JSONObject(draft.toString()).put("adjustment", false).put("locked", draft.text("status") != "draft")
    private val entries = mutableMapOf(SAMPLE_PERIOD to exampleEntry(SAMPLE_PAYSLIP))
    private val history = mutableMapOf<String, MutableList<JSONObject>>()
    private val payments = mutableMapOf<String, JSONObject>()
    private val token = "b".repeat(64)
    private val imports = ExamplePayrollImports()

    private fun person() = JSONObject().put("employeeId", SAMPLE_PERSON).put("employeeNumber", "32")
        .put("termId", SAMPLE_TERM).put("payslipName", "Alex Lane").put("departmentName", "Operations")
        .put("departmentId", SAMPLE_TERM)

    private fun exampleEntry(id: String): JSONObject {
        fun line(kind: String, name: String, amount: String) = JSONObject().put("kind", kind).put("label", name).put("amount", amount)
        return person().put("id", id).put("gross", "2300.00").put("net", "1940.00").put("employerLiability", "100")
            .put("source", JSONObject().put("kind", "calculated").put("rulesVersion", "2026.1"))
            .put("sourceReference", "November payroll")
            .put("lines", JSONArray().put(line("earning", "Monthly pay", "2300")).put(line("deduction", "PAYE", "360"))
                .put(line("employerLiability", "National Insurance", "100")))
    }

    private fun details(run: JSONObject): JSONObject {
        val entry = entries[run.id]
        val events = history[run.id].orEmpty()
        val excluded = events.lastOrNull()?.optBoolean("excluded") == true
        val rows = JSONArray()
        if (entry != null) rows.put(entry)
        val outstanding = JSONArray()
        if (entry == null && !excluded && run.isNull("correctsPeriodId")) outstanding.put(person())
        val skipped = JSONArray()
        if (excluded) skipped.put(person())
        val items = JSONArray().put(JSONObject().put("name", "Travel").put("kind", "earning"))
        val batches = payments.getOrPut(run.id) {
            JSONObject().put("version", 0).put("reportingTimezone", "Europe/London").put("batches", JSONArray())
        }
        return JSONObject(run.toString()).put("entries", rows).put("payments", batches).put("outstandingPeople", outstanding)
            .put("excludedPeople", skipped).put("participationHistory", JSONArray(events)).put("regularItems", items)
            .put("differences", JSONArray()).put("differencePercent", 10).put("outsideDepartmentCount", 0)
            .put("canApprove", entry != null && run.text("status") == "draft").put("needsOtherApprover", false)
    }

    private fun payslip(id: String): JSONObject {
        val run = periods.single { entries[it.id]?.id == id && it.text("status") == "finalized" }
        val entry = entries.getValue(run.id)
        val view = JSONObject(entry.toString()).put("workerName", "Alex Lane").put("jobTitle", "Designer")
            .put("employer", "Maple Studio").put("basis", entry.obj("source").text("kind"))
            .put("adjustment", !run.isNull("correctsPeriodId"))
        for (name in listOf("startOn", "endOn", "payOn", "currency")) view.put(name, run.text(name))
        return JSONObject().put("entry", entry).put("period", run).put("view", view)
    }

    fun read(uri: Uri, body: String?): String? {
        val parts = uri.pathSegments
        if (parts.getOrNull(3) != "payroll") return null
        val result = when (parts.getOrNull(4)) {
            "periods" -> details(periods.single { it.id == parts.last() })
            "payslips" -> payslip(parts.last())
            "imports" -> imports.answer(uri, body)
            "runs" -> {
                val run = periods.single { it.id == parts[5] }
                val input = JSONObject(requireNotNull(body))
                check(input.getInt("expectedVersion") == run.getInt("version") && run.text("status") == "draft")
                check(parts[7] == SAMPLE_PERSON)
                if (parts.last() == "preview") {
                    JSONObject().put("status", "calculated").put("policyVersion", "2026.1").put("currency", "GBP")
                        .put("gross", "2300").put("incomeTax", "360").put("employeeContributions", "0")
                        .put("employerContributions", "100").put("net", "1940").put("employerCost", "2400")
                        .put("previewToken", token)
                } else {
                    check(input.text("previewToken") == token && parts.last() == "apply")
                    val entry = exampleEntry(UUID.randomUUID().toString()).put("sourceReference", run.text("payOn"))
                    entries[run.id] = entry
                    run.put("version", run.getInt("version") + 1).put("attention", "approve")
                    JSONObject().put("key", input.getString("key")).put("id", entry.id)
                }
            }
            else -> return null
        }
        return JSONObject().put("data", result).toString()
    }

    fun command(input: JSONObject, result: String): String {
        val action = input.getString("action")
        if (action == "period") {
            periods.add(0, input.put("id", result).put("status", "draft").put("version", 1))
            return result
        }
        val run = periods.single { it.id == input.text("periodId") }
        check(input.getInt("version") == run.getInt("version"))
        val next = run.getInt("version") + 1
        when (action) {
            "correct", "prepareTermCorrection" -> {
                check(run.text("status") == "finalized")
                val adjustment = JSONObject(run.toString()).put("id", result).put("correctsPeriodId", run.id)
                    .put("status", "draft").put("version", 1).put("reason", input.text("reason"))
                periods.add(0, adjustment)
                if (action == "prepareTermCorrection") finished.put("correctionId", result)
                return result
            }
            "approve" -> {
                check(run.text("status") == "draft" && entries.containsKey(run.id))
                run.put("status", "approved").put("attention", "finish")
            }
            "finalize" -> {
                check(run.text("status") == "approved")
                run.put("status", "finalized").remove("attention")
            }
            "participation" -> {
                check(input.text("termId") == SAMPLE_TERM && run.text("status") == "draft")
                history.getOrPut(run.id) { mutableListOf() }.add(input.put("employeeNumber", "32").put("version", next))
                if (input.getBoolean("excluded")) entries.remove(run.id)
                run.remove("attention")
            }
            "entry" -> {
                check(run.text("status") == "draft" && input.text("employeeId") == SAMPLE_PERSON)
                val lines = input.rows("lines")
                fun sum(kind: String) = lines.filter { it.text("kind") == kind }.sumOf { it.text("amount").toBigDecimal() }
                val gross = sum("earning")
                entries[run.id] = person().put("id", result).put("lines", input.getJSONArray("lines"))
                    .put("gross", gross.toPlainString()).put("net", (gross - sum("deduction")).toPlainString())
                    .put("employerLiability", sum("employerLiability").toPlainString())
                    .put("sourceReference", input.getString("sourceReference")).put("source", JSONObject().put("kind", "staff_entered"))
                run.put("attention", "approve")
            }
            "markPaid", "undoPayment" -> {
                val data = payments.getValue(run.id)
                check(run.text("status") == "finalized" && input.getInt("paymentVersion") == data.getInt("version"))
                if (action == "markPaid") {
                    check(input.cardStrings("entryIds") == listOf(entries.getValue(run.id).id))
                    data.getJSONArray("batches").put(input.put("id", result).put("undone", false)
                        .put("recordedBy", "Payroll office").put("recordedAt", "2026-12-04T12:00:00.000Z"))
                } else {
                    data.rows("batches").single { it.id == input.getString("batchId") }
                        .put("undone", true).put("undoReason", input.getString("reason"))
                }
                data.put("version", data.getInt("version") + 1)
                return result
            }
            else -> error(action)
        }
        run.put("version", next)
        return result
    }
}

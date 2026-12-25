package works.nessie.chat

import android.net.Uri
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/** Paste a header and one row to exercise the picker, mapping, recheck, receipt and undo flow. */
internal class ExamplePayrollImports {
    private val history = mutableMapOf<String, JSONObject>()
    private val sources = mutableMapOf<String, JSONObject>()
    private val checked = mutableMapOf<String, JSONObject>()
    private val token = "d".repeat(64)

    fun answer(uri: Uri, body: String?): Any {
        val target = uri.pathSegments[5]
        val input = body?.let { JSONObject(it) } ?: JSONObject()
        val source = input.obj("source")
        val choices = input.obj("choices")
        val key = input.text("key")
        return when (uri.lastPathSegment) {
            "inspect" -> {
                if (target == "people") check(input.text("employerId") == SAMPLE_PERSON)
                val rows = Base64.decode(source.getString("bytes"), Base64.DEFAULT).decodeToString().trim().lines()
                check(rows.size == 2)
                val fields = when {
                    target == "people" -> listOf("number", "payslipName")
                    target.startsWith("hours-") -> listOf("number", "date", "normalHours")
                    else -> listOf("number", "gross", "net")
                }
                val columns = rows.first().split('\t', ',')
                check(columns.size == fields.size)
                JSONObject().put("columns", JSONArray(columns)).put("mapping", JSONArray(fields))
                    .put("rows", JSONArray().put(JSONArray(rows.last().split('\t', ',')))).put("currency", "GBP")
                    .put("people", JSONArray().put(JSONObject().put("id", SAMPLE_PERSON).put("number", "32")))
                    .put("duplicate", history[target]?.takeUnless { it.optBoolean("undone") }).put("total", JSONObject.NULL)
            }
            "check" -> {
                if (target == "people") check(choices.text("employerId") == SAMPLE_PERSON)
                val row = choices.rows("decisions").firstOrNull()
                val status = when {
                    row?.optBoolean("skip") == true -> "skip"
                    row?.optBoolean("create") == true -> "create"
                    "number" !in choices.cardStrings("mapping") -> "unmatched"
                    else -> "ready"
                }
                checked[target] = input
                JSONObject().put("rows", JSONArray().put(JSONObject().put("row", 2).put("number", "32").put("status", status)))
                    .put("totals", JSONArray()).put("token", if (status == "unmatched") JSONObject.NULL else token)
            }
            "apply" -> {
                val preview = checked.getValue(target)
                check(preview.obj("choices").financeSame(choices) && preview.obj("source").financeSame(source))
                check(input.text("token") == token && financeId(key))
                sources[target] = source
                history[target] = JSONObject().put("id", key).put("date", "2026-12-04T14:31:00.000Z")
                    .put("canUndo", true).put("undone", false).put("count", 1).put("name", source.text("name"))
                JSONObject().put("key", key).put("id", key)
            }
            "history" -> {
                val id = uri.getQueryParameter("id")
                if (id == null) JSONArray(listOfNotNull(history[target]))
                else {
                    check(id == history.getValue(target).id)
                    JSONObject().put("source", sources.getValue(target))
                }
            }
            "undo" -> {
                val receipt = history.getValue(target)
                check(receipt.id == input.id && receipt.getBoolean("canUndo") && financeId(key))
                receipt.put("undone", true).put("canUndo", false)
                JSONObject().put("key", key).put("id", input.id)
            }
            else -> error("Unknown import request")
        }
    }
}

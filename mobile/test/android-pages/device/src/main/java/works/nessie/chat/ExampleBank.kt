package works.nessie.chat

import android.net.Uri
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import java.util.UUID

internal const val SAMPLE_LINE = "351ff101-7e34-4cc7-8607-66a5f5997771"
internal const val SAMPLE_STATEMENT = "361ff101-7e34-4cc7-8607-66a5f5997771"

/** One statement with a payment that can also be matched against two smaller entries. */
internal class ExampleBank {
    private val primary = "fe4f0882-19c1-4738-b67b-85f41d8df721"
    private val entry = "4917d146-eda0-43bd-96f7-83f57ef98d94"
    private fun row(id: String, title: String, amount: String) = JSONObject().put("id", id)
        .put("title", title).put("description", title).put("date", "2026-11-01").put("currency", "GBP")
        .put("account", "Trading").put("accountId", primary).put("amount", amount)
    private val candidates = listOf(row(entry, "Train", "-23.40"), row(UUID.randomUUID().toString(), "Ticket", "-20.00"),
        row(UUID.randomUUID().toString(), "Seat", "-3.40"))
    private var matched = emptyList<JSONObject>()
    private var closed = false
    private var end = "2026-11-30"
    private var balance = "1542.09"
    private var revision = 1
    private val events = mutableListOf<JSONObject>()
    private val history = mutableListOf<JSONObject>()
    private val filename = "bank.csv"

    fun rows(uri: Uri): List<JSONObject> {
        val tab = uri.getQueryParameter("statementView")
        if (uri.getQueryParameter("candidateFor") == SAMPLE_LINE) {
            return if (uri.getQueryParameter("candidateGroup") == "true") candidates else candidates.take(1)
        }
        if (tab == "statements") {
            val diff = balance.toBigDecimal() - "1542.09".toBigDecimal()
            val statement = JSONObject().put("id", SAMPLE_STATEMENT).put("revision", revision).put("closed", closed)
                .put("endDate", end).put("closingAmount", balance).put("recordedBalance", "1542.09")
                .put("difference", diff.toPlainString()).put("filename", filename).put("history", JSONArray(events))
                .put("unmatched", if (matched.isEmpty()) 1 else 0).put("unmatchedEntries", if (matched.isEmpty()) 1 else 0)
                .put("importedOn", wireTime(Date())).put("canReopen", closed)
                .put("canClose", !closed && matched.isNotEmpty() && diff.signum() == 0)
            return listOf(row(SAMPLE_STATEMENT, filename, balance).put("date", end).put("statement", statement))
        }
        if ((tab == "matched" && matched.isEmpty()) || (tab == "unmatched" && matched.isNotEmpty())) return emptyList()
        val source = JSONObject().put("statementId", SAMPLE_STATEMENT).put("filename", filename).put("endDate", end).put("row", 2)
        return listOf(row(SAMPLE_LINE, "Rail fare", "-23.40").put("locked", closed).put("reference", "Rail-1")
            .put("source", source).put("matched", matched.isNotEmpty()).put("matchedEntries", JSONArray(matched))
            .put("matchHistory", JSONObject().put("total", history.size).put("rows", JSONArray(history))))
    }

    fun review(input: JSONObject, data: JSONObject) {
        val raw = Base64.decode(input.getString("original"), Base64.DEFAULT)
        check(raw.size in 1..512 * 1024 && input.text("accountId") == primary)
        val valid = raw.decodeToString().trim().startsWith("reference,date,description,amount")
        val rows = JSONArray()
        val issues = JSONArray()
        if (valid) rows.put(JSONObject().put("row", 2).put("description", "Rail fare").put("externalId", "Rail-1")
            .put("date", "2026-11-01").put("duplicate", false).put("amount", "-23.40"))
        else issues.put(JSONObject().put("code", "header").put("row", 1))
        data.put("accountId", primary).put("currency", "GBP").put("rows", rows).put("issues", issues)
    }

    fun save(command: JSONObject): String {
        val action = command.text("action")
        if (action == "matchGroup") {
            check(!closed && command.text("lineId") == SAMPLE_LINE)
            val old = command.getJSONArray("expectedEntryIds")
            check((0 until old.length()).map { old.getString(it) }.toSet() == matched.map { it.id }.toSet())
            val ids = command.getJSONArray("entryIds")
            val next = (0 until ids.length()).map { index -> candidates.single { it.id == ids.getString(index) } }
            check(next.isEmpty() || next.sumOf { it.text("amount").toBigDecimal() }.compareTo("-23.40".toBigDecimal()) == 0)
            history.add(0, JSONObject().put("at", wireTime(Date())).put("actorId", "bookkeeper")
                .put("key", UUID.randomUUID().toString()).put("previousEntries", JSONArray(matched)).put("entries", JSONArray(next)))
            matched = next
            return SAMPLE_LINE
        }
        if (action == "statementImport") {
            end = command.obj("source").getString("endDate")
            balance = command.obj("source").getString("closingAmount")
            return SAMPLE_STATEMENT
        }
        check(command.getInt("expectedRevision") == revision && command.text("statementId") == SAMPLE_STATEMENT)
        val event = JSONObject().put("sequence", revision++).put("at", wireTime(Date())).put("reason", command.opt("reason"))
        when (action) {
            "statementCorrect" -> {
                event.put("action", "corrected").put("previousClosingAmount", balance).put("previousEndDate", end)
                end = command.getString("endDate")
                balance = command.getString("closingAmount")
            }
            "statementClose" -> { check(matched.isNotEmpty()); event.put("action", "closed"); closed = true }
            "statementReopen" -> { event.put("action", "reopened"); closed = false }
            else -> throw PageFailure("HTTP_400")
        }
        events.add(0, event.put("endDate", end).put("recordedBalance", "1542.09").put("closingAmount", balance))
        return SAMPLE_STATEMENT
    }
}

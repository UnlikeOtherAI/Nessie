package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Date

/** Offline books shared by the chart, history, source review, posting and closing screens. */
internal class ExampleLedger {
    private val book = "110673b2-89a7-408c-9e46-f7484982cdca"
    private val bank = "260673b2-89a7-408c-9e46-f7484982cdca"
    private val travel = "360673b2-89a7-408c-9e46-f7484982cdca"
    private val journal = "460673b2-89a7-408c-9e46-f7484982cdca"
    private val source = "560673b2-89a7-408c-9e46-f7484982cdca"
    private var closed = "2026-10-31"
    private var sequence = 5
    private fun account(id: String, code: String, name: String, kind: String) =
        JSONObject().put("id", id).put("code", code).put("name", name).put("kind", kind)
    private val accounts = listOf(account(bank, "1000", "Bank", "asset"), account(travel, "5000", "Travel", "expense"))
    private val ref = JSONObject().put("id", source).put("kind", "cash_entry")
    private var entry = JSONObject().put("id", journal).put("action", "post").put("journalKind", "manual")
        .put("date", "2026-11-02").put("memo", "November train").put("sequence", "5")
        .put("actorId", "me").put("recordedAt", wireTime(Date())).put("sources", JSONArray().put(ref))
        .put("lines", JSONArray(accounts.mapIndexed { index, account ->
            JSONObject().put("account", account).put("accountId", account.id)
                .put("side", if (index == 0) "credit" else "debit").put("amount", "23.40")
        }))
    fun answer(path: String, body: String?, data: JSONObject): String {
        val area = path.substringBefore('?').removePrefix("$FINANCE_API/general-ledger")
        when (area) {
            "/proposals" -> return JSONObject().put("data", JSONArray()).toString()
            "/close-review" -> data.put("from", "2026-01-01").put("until", path.substringAfter("until="))
                .put("pending", 4).put("hash", "a".repeat(64))
            "/history" -> data.put("rows", JSONArray().put(entry)).put("throughSequence",
                android.net.Uri.parse(path).getQueryParameter("throughSequence") ?: sequence.toString())
            "/journals/$journal" -> data.put("currency", "GBP").put("journal", entry)
            "/sources" -> {
                val kind = android.net.Uri.parse(path).getQueryParameter("kind")
                val row = JSONObject().put("ref", ref).put("date", "2026-11-22").put("label", "Station")
                    .put("currency", "GBP").put("amount", "-12.00").put("postingAmount", "12.00")
                data.put("rows", if (kind == "cash_entry") JSONArray().put(row) else JSONArray())
            }
            "/sources/cash_entry/$source/counterparts" -> data.put("rows", JSONArray()).put("more", false)
            "" -> if (body == null) {
                data.put("today", "2026-12-21").put("canWrite", true).put("canClose", true)
                    .put("accounts", JSONArray(accounts)).put("book", JSONObject().put("id", book)
                        .put("opensOn", "2026-01-01").put("currency", "GBP")
                        .put("closedThrough", closed).put("throughSequence", sequence.toString()))
            } else {
                val request = JSONObject(body)
                val command = request.getJSONObject("command")
                when (command.text("action")) {
                    "close" -> {
                        check(command.text("expectedThroughSequence") == sequence.toString())
                        check(command.text("expectedSourceCoverage") == "a".repeat(64))
                        closed = command.getString("date")
                    }
                    "post" -> {
                        val lines = command.rows("lines")
                        val totals = lines.groupBy { it.text("side") }.mapValues { (_, rows) ->
                            rows.sumOf { it.text("amount").toBigDecimal() }
                        }
                        check(totals.getValue("debit").compareTo(totals.getValue("credit")) == 0)
                        for (line in lines) line.put("account", accounts.single { it.id == line.text("accountId") })
                        entry.put("memo", command.text("memo")).put("date", command.text("date"))
                            .put("lines", JSONArray(lines)).put("sequence", (sequence + 1).toString())
                            .put("journalKind", command.text("kind"))
                    }
                    else -> throw PageFailure("HTTP_403")
                }
                sequence++
                data.put("id", journal).put("key", request.getString("key")).put("sequence", sequence.toString())
            }
            else -> throw PageFailure("HTTP_404")
        }
        return JSONObject().put("data", data).toString()
    }
}

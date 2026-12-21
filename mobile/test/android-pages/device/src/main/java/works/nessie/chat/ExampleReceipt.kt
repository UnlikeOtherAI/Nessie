package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Date

internal const val SAMPLE_RECEIPT = "1917d146-eda0-43bd-96f7-83f57ef98d94"

internal class ExampleReceipt {
    private val entry = "4917d146-eda0-43bd-96f7-83f57ef98d94"
    private val category = JSONObject().put("name", "Travel").put("id", "5917d146-eda0-43bd-96f7-83f57ef98d94")
    private var applied: JSONObject? = null
    var revision = 1
        private set
    private var state = "unposted"
    private var movement: JSONObject? = null
    private var suggestion: JSONObject? = null
    private var lines = JSONObject().put("total", JSONObject.NULL).put("rows", JSONArray())
    private var receipt = JSONObject().put("label", "Train").put("date", "2026-11-01").put("merchant", "Rail")
        .put("receiptNumber", "R-115").put("money", JSONObject().put("currency", "GBP").put("amount", "23.40"))
    private val history = mutableListOf(event("saved"))
    private fun event(kind: String) = JSONObject().put("kind", kind).put("actorName", "Bookkeeper")
        .put("recordedAt", wireTime(Date())).put("revision", revision)

    fun read(path: String, data: JSONObject) {
        val area = path.substringBefore('?')
        when {
            area.endsWith("/category-suggestion") -> {
                suggestion = JSONObject().put("current", true).put("state", "suggested")
                    .put("category", category).put("reason", "Train ticket").put("read", JSONObject().put("date", "2026-11-02"))
            }
            area.endsWith("/category") -> data.put("revision", revision).put("receiptId", SAMPLE_RECEIPT)
                .put("write", true).put("editable", state != "voided").put("categories", JSONArray().put(category))
                .put("applied", applied).put("entryId", movement?.id).put("suggestion", suggestion)
            area.contains("/receipt-matches/") -> {
                val candidate = JSONObject().put("id", entry).put("title", "Train").put("date", "2026-11-01")
                    .put("receiptRevision", revision).put("account", "Trading")
                data.put("source", "receipt").put("sourceId", SAMPLE_RECEIPT).put("page", 1)
                    .put("hasNext", false).put("candidates", JSONArray().put(candidate))
            }
            else -> {
                for (key in listOf("money", "date", "merchant", "label", "vatAmount", "receiptNumber")) data.put(key, receipt.opt(key))
                data.put("id", SAMPLE_RECEIPT).put("revision", revision).put("status", state).put("filename", "train.pdf")
                    .put("movement", movement).put("write", true).put("post", true).put("void", true).put("link", true)
                    .put("historyPage", 1).put("historyTotal", history.size).put("history", JSONArray(history)).put("lines", lines)
            }
        }
    }

    fun save(command: JSONObject): String {
        val action = command.getString("action")
        if (action != "receipt") check(command.getInt("expectedRevision") == revision)
        revision++
        val item = when (action) {
            "receipt", "editReceipt" -> event("edited").put("previous", receipt).also { receipt = command }
            "categoriseReceipt" -> {
                applied = if (command.text("categoryId") == category.id) category else null
                event("categorised").put("category", applied)
            }
            "setReceiptLines" -> event("lines").put("previous", lines).also {
                val rows = command.rows("lines").map {
                    val value = it.text("quantity").toBigDecimal() * it.text("unitPrice").toBigDecimal()
                    it.put("netAmount", value.toPlainString()).put("grossAmount", value.toPlainString())
                }
                val sum = rows.sumOf { it.text("grossAmount").toBigDecimal() }
                lines = JSONObject().put("rows", JSONArray(rows)).put("total", if (rows.isEmpty()) JSONObject.NULL else sum.toPlainString())
            }
            "postReceipt", "matchReceipt" -> {
                state = "posted"
                movement = JSONObject().put("id", entry).put("title", "Train").put("account", "Trading")
                    .put("date", "2026-11-01").put("matched", false).put("existing", action == "matchReceipt")
                event(if (action == "matchReceipt") "matched" else "posted").put("movement", movement)
            }
            "detachReceipt" -> {
                state = "unposted"
                event("detached").put("reason", command.text("reason")).put("movement", movement).also { movement = null }
            }
            "voidReceipt" -> {
                state = "voided"
                event("voided").put("reason", command.getString("reason"))
            }
            else -> throw PageFailure("HTTP_400")
        }
        history.add(0, item)
        return SAMPLE_RECEIPT
    }
}

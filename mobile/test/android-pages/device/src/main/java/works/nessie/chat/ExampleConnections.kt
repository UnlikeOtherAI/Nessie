package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Date

internal const val SAMPLE_BANK = "ed37745c-f4de-4c28-9676-465d1aaa69c5"

/** Offline approval result. Never send a user to a real bank from this fixture. */
internal class ExampleConnections {
    private var status = "pending"
    private var snapshot: JSONObject? = null
    private val provider = JSONObject().put("id", "finapi").put("environment", "sandbox")
    private val connection = JSONObject().put("id", SAMPLE_BANK).put("provider", "finapi").put("own", true)
        .put("institution", "Sample Bank").put("environment", "sandbox")
    private val other = JSONObject(connection.toString()).put("id", "dc37745c-f4de-4c28-9676-465d1aaa69c5")
        .put("institution", "Shared Bank").put("status", "pending").put("own", false)

    fun answer(path: String, data: JSONObject) {
        when (path.substringBefore('?').substringAfterLast('/')) {
            "bank-connections" -> {
                val rows = JSONArray().put(other)
                if (status != "disconnected") rows.put(connection.put("status", status).put("snapshot", snapshot))
                data.put("providers", JSONArray().put(provider)).put("connections", rows)
                    .put("canLink", true).put("canDisconnect", true)
            }
            "directory" -> {
                val bank = JSONObject().put("id", "123").put("name", "Sample Bank").put("test", true).put("country", "DE")
                data.put("countries", JSONArray().put("DE")).put("banks", JSONArray().put(bank)).put("hasMore", false)
            }
            "finish" -> status = "connected"
            "refresh" -> {
                check(status == "connected")
                val account = JSONObject().put("name", "Trading").put("mask", "0025").put("current", "1542.09").put("currency", "GBP")
                val transaction = JSONObject().put("account", "Trading").put("date", "2026-11-01").put("description", "Train")
                    .put("amount", "-23.40").put("currency", "GBP").put("pending", true)
                connection.put("refreshedAt", wireTime(Date()))
                snapshot = JSONObject().put("accounts", JSONArray().put(account)).put("transactions", JSONArray().put(transaction))
                    .put("transactionsReady", true)
            }
            "disconnect" -> { check(status == "connected"); status = "disconnected"; snapshot = null }
        }
        data.put("id", SAMPLE_BANK).put("status", status)
    }
}

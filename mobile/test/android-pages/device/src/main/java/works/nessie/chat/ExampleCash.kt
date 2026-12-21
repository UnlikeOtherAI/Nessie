package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Exercise account lifecycle and currency handling without touching a real cash book. */
internal class ExampleCash {
    private val primary = "fe4f0882-19c1-4738-b67b-85f41d8df721"
    private val accounts = mutableListOf(
        account(primary, "Trading", "GBP", "1542.09"),
        account("77ebda0b-9989-4286-9efd-6673464f162f", "Euro", "EUR", "-15.50"),
    )
    private val receipts = listOf("Train", "Lunch", "Taxi").mapIndexed { index, name ->
        account(UUID.randomUUID().toString(), name, "GBP", listOf("23.40", "9.15", "18.00")[index])
            .put("receiptStatus", if (index == 2) "posted" else "unposted")
    }
    private val outcomes = mutableMapOf<String, String>()
    private fun account(id: String, name: String, currency: String, amount: String) =
        JSONObject().put("id", id).put("title", name).put("currency", currency)
            .put("amount", amount).put("opening", amount).put("date", "2026-11-01").put("archived", false)

    fun answer(path: String, body: String?, data: JSONObject) {
        if (body != null) {
            val request = JSONObject(body)
            val key = request.getString("key")
            check(financeId(key))
            val id = outcomes.getOrPut(key) { save(request.getJSONObject("command")) }
            data.put("key", key).put("resultId", id)
            return
        }
        val uri = Uri.parse(path)
        val area = uri.getQueryParameter("area")
        val selected = uri.getQueryParameter("accountId")
        val status = uri.getQueryParameter("receiptStatus")
        val search = uri.getQueryParameter("search").orEmpty()
        val rows = when (area) {
            "accounts" -> accounts.filter { uri.getQueryParameter("activeOnly") != "true" || !it.getBoolean("archived") }
            "receipts" -> receipts.filter { status == null || it.text("receiptStatus") == (if (status == "auto") "unposted" else status) }
            "transactions" -> if (selected == null || selected == primary) listOf(
                account("4917d146-eda0-43bd-96f7-83f57ef98d94", "Train", "GBP", "-23.40")
                    .put("accountId", primary).put("account", "Trading").put("matched", false).put("kind", "entry"),
            ) else emptyList()
            else -> emptyList()
        }.filter { it.text("title").contains(search, true) }
        data.put("area", area).put("page", 1).put("read", true).put("write", true).put("reconcile", true)
            .put("preferredCurrency", "GBP").put("rows", JSONArray(rows)).put("total", rows.size)
        if (selected != null) data.put("selectedAccount", accounts.single { it.id == selected })
        if (status == "auto") data.put("selectedReceiptStatus", "unposted")
    }

    private fun save(command: JSONObject): String {
        if (command.text("action") == "account") {
            val money = command.obj("opening")
            val id = UUID.randomUUID().toString()
            accounts.add(account(id, command.getString("name"), money.getString("currency"), money.getString("amount")))
            return id
        }
        val row = accounts.single { it.id == command.text("accountId") }
        when (command.getString("action")) {
            "renameAccount" -> {
                check(command.text("expectedName") == row.text("title"))
                row.put("title", command.getString("name"))
            }
            "archiveAccount" -> row.put("archived", true)
            "reactivateAccount" -> row.put("archived", false)
            else -> throw PageFailure("HTTP_400")
        }
        return row.id
    }
}

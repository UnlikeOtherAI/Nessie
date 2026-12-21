package works.nessie.chat

import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal data class CashEntry(
    val action: String, val fixed: JSONObject?, val values: Map<String, String>, val picks: Map<String, JSONObject> = emptyMap(),
) {
    companion object {
        fun initial(action: String, page: JSONObject): CashEntry {
            val row = page.optJSONObject("selectedAccount")
            return CashEntry(action, row, mapOf(
                "date" to SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date()), "opening" to "0",
                "currency" to page.text("preferredCurrency"),
                "name" to if (action == "renameAccount") row?.text("title").orEmpty() else "",
            ))
        }
    }

    fun allowed(page: JSONObject): Boolean {
        if (!page.getBoolean("write")) return false
        val account = page.optJSONObject("selectedAccount")
        if (account?.id != fixed?.id) return false
        val archived = account?.optBoolean("archived") == true
        return when (action) {
            "renameAccount" -> account != null && account.text("title") == fixed?.text("title")
            "reactivateAccount" -> account != null && archived
            "archiveAccount" -> account != null && !archived
            "account" -> account == null && page.text("area") == "accounts"
            "supplier" -> account == null && page.text("area") == "suppliers"
            "entry", "transfer" -> !archived && page.text("area") == "transactions" &&
                account?.text("currency") == fixed?.text("currency")
            else -> false
        }
    }

    val account get() = fixed ?: picks["account"]
    val source get() = account?.text("currency").orEmpty()
    val target get() = picks["destination"]?.text("currency").orEmpty()
    val foreign get() = target.isNotEmpty() && source.isNotEmpty() && source != target
    operator fun get(key: String) = values[key].orEmpty()
    fun change(key: String, value: String) = copy(values = values + (key to value))

    fun pick(key: String, row: JSONObject?): CashEntry {
        val next = picks.toMutableMap()
        if (key == "account") {
            next.remove("destination")
            next.remove("receipt")
        }
        if (row == null) next.remove(key) else next[key] = row
        val fields = if (key in listOf("account", "destination")) values - "receivedAmount" else values
        return copy(picks = next, values = fields)
    }

    private fun label(key: String) = get(key).trim().takeIf { it.length in 1..240 }

    private fun amount(key: String, currency: String, signed: Boolean = false): String? {
        val scale = recordFinanceScales[currency] ?: return null
        val value = financeDecimal(get(key), scale, signed) ?: return null
        return value.takeIf { key == "opening" || it.any { digit -> digit in '1'..'9' } }
    }

    fun command(): JSONObject? {
        val command = JSONObject().put("action", action)
        when (action) {
            "account" -> {
                command.put("name", label("name") ?: return null).put("date", get("date"))
                command.put("opening", JSONObject().put("currency", get("currency"))
                    .put("amount", amount("opening", get("currency"), true) ?: return null))
            }
            "supplier" -> {
                if (get("reference").trim().length > 240) return null
                command.put("name", label("name") ?: return null).put("reference", get("reference").trim())
            }
            "renameAccount", "archiveAccount", "reactivateAccount" -> {
                val row = fixed ?: return null
                command.put("accountId", row.id)
                if (action == "renameAccount") command.put("expectedName", row.text("title"))
                    .put("name", label("name")?.takeIf { it != row.text("title") } ?: return null)
            }
            "entry", "transfer" -> {
                val from = account ?: return null
                command.put("accountId", from.id).put("date", get("date")).put("description", label("description") ?: return null)
                    .put("amount", amount("amount", source, action == "entry") ?: return null)
                if (action == "entry") {
                    if (get("category").isNotEmpty()) command.put("categoryId", get("category"))
                    command.put("receiptId", picks["receipt"]?.id ?: JSONObject.NULL)
                    command.put("supplierId", picks["supplier"]?.id ?: JSONObject.NULL)
                } else {
                    val to = picks["destination"] ?: return null
                    if (to.id == from.id || target !in recordFinanceScales) return null
                    command.put("destinationId", to.id)
                    if (foreign) command.put("receivedAmount", amount("receivedAmount", target) ?: return null)
                    if (get("feeAmount").isNotEmpty()) command.put("feeAmount", amount("feeAmount", source) ?: return null)
                }
            }
            else -> return null
        }
        return command
    }
}

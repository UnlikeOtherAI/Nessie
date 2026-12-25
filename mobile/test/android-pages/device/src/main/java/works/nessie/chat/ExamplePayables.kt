package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.util.UUID

internal const val SAMPLE_SUPPLIER = "0aa2eed1-fa4c-49e0-b43c-cf7e99bc4aa4"
internal const val SAMPLE_BILL = "12a2eed1-fa4c-49e0-b43c-cf7e99bc4aa4"

internal class ExamplePayables {
    private val account = "fe4f0882-19c1-4738-b67b-85f41d8df721"
    private val entry = "4917d146-eda0-43bd-96f7-83f57ef98d94"
    private fun money(amount: String) = JSONObject().put("currency", "GBP").put("amount", amount)
    private val supplier = JSONObject().put("id", SAMPLE_SUPPLIER).put("name", "Rail").put("reference", "R-115")
    private val debit = JSONObject().put("id", entry).put("accountId", account).put("accountName", "Trading")
        .put("description", "Train").put("date", "2026-11-01").put("bookedOn", "2026-11-02").put("money", money("23.40"))
    private val bills = mutableListOf(JSONObject().put("id", SAMPLE_BILL).put("reference", "Rail 204")
        .put("issuedOn", "2026-11-01").put("dueOn", "2026-11-30").put("sourceReceiptId", SAMPLE_RECEIPT)
        .put("total", money("25.00")).put("due", money("25.00")).put("revision", 1).put("canVoid", true))
    private val adjustments = mutableMapOf<String, MutableList<JSONObject>>()
    private val operations = mutableMapOf<String, String>()

    fun answer(path: String, body: String?, data: JSONObject) {
        if (body != null) {
            val request = JSONObject(body)
            val key = request.getString("key")
            val result = operations.getOrPut(key) { save(request.getJSONObject("command")) }
            data.put("key", key).put("resultId", result)
            return
        }
        val uri = Uri.parse(path)
        val id = uri.getQueryParameter("billId")
        val since = uri.getQueryParameter("since")
        val until = uri.getQueryParameter("until")
        val unpaid = uri.path?.endsWith("/unpaid") == true
        data.put("page", 1)
        if (uri.path?.endsWith("/payment-entries") == true) {
            val match = debit.text("description").contains(uri.getQueryParameter("search").orEmpty(), true)
            data.put("billId", id).put("total", if (match) 1 else 0).put("entries", if (match) JSONArray().put(debit) else JSONArray())
            return
        }
        val rows = if (unpaid) {
            data.put("since", since).put("until", until)
            bills.filter { it.text("dueOn") >= since.orEmpty() && it.text("dueOn") <= (until ?: "9999-12-31") &&
                it.obj("due").text("amount").toBigDecimal().signum() > 0 }
                .map { JSONObject(it.toString()).put("supplierId", supplier.id).put("supplierName", "Rail") }
        } else {
            check(uri.getQueryParameter("supplierId") == supplier.id)
            data.put("supplier", supplier).put("write", true)
            if (id != null) {
                val items = adjustments[id].orEmpty()
                data.put("selectedBill", JSONObject(bills.single { it.id == id }.toString())
                    .put("adjustmentCount", items.size).put("adjustments", JSONArray(items)))
            }
            bills
        }
        val balances = rows.groupBy { it.obj("due").text("currency") }.map { (currency, items) ->
            val total = items.sumOf { it.obj("due").text("amount").toBigDecimal() }
            JSONObject().put("currency", currency).put("amount", total.toPlainString())
        }
        data.put("balances", JSONArray(balances)).put("bills", JSONArray(rows)).put("count", rows.size)
    }

    private fun save(command: JSONObject): String {
        val action = command.text("action")
        if (action == "bill") {
            val id = UUID.randomUUID().toString()
            bills.add(command.put("id", id).put("total", command.obj("money")).put("due", command.obj("money"))
                .put("revision", 1).put("canVoid", true))
            return id
        }
        val bill = bills.single { it.id == command.text("billId") }
        check(command.getInt("expectedRevision") == bill.getInt("revision"))
        val history = adjustments.getOrPut(bill.id) { mutableListOf() }
        val due = bill.obj("due").text("amount").toBigDecimal()
        val item = JSONObject().put("id", UUID.randomUUID().toString()).put("reference", command.getString("reference"))
            .put("date", command.getString("date")).put("kind", action).put("canReverse", action in listOf("credit", "payment"))
        val delta = when (action) {
            "credit", "payment" -> {
                if (action == "payment") {
                    item.put("entryId", entry).put("allocation", command.has("existingEntryId"))
                    if (command.has("existingEntryId")) {
                        check(command.text("existingEntryId") == entry && command.text("accountId") == account)
                        check(command.text("amount") == "23.40" && command.text("date") == "2026-11-01")
                    }
                }
                -command.text("amount").toBigDecimal()
            }
            "reversal", "reverseCredit" -> {
                val original = history.single { it.id == command.text("adjustmentId") && it.getBoolean("canReverse") }
                original.put("canReverse", false)
                item.put("kind", if (action == "reversal") "reversal" else "credit_reversal")
                    .put("allocation", original.optBoolean("allocation")).put("reversesReference", original.text("reference"))
                original.obj("money").text("amount").toBigDecimal()
            }
            else -> {
                check(action == "voidBill" && bill.getBoolean("canVoid"))
                bill.put("voidedOn", command.getString("date"))
                item.put("kind", "void")
                -due
            }
        }
        check(due + delta >= BigDecimal.ZERO)
        val currency = bill.obj("total").text("currency")
        history.add(0, item.put("money", money(delta.abs().toPlainString()).put("currency", currency)))
        bill.put("revision", bill.getInt("revision") + 1).put("canVoid", false)
            .put("due", money((due + delta).toPlainString()).put("currency", currency))
        return bill.id
    }
}

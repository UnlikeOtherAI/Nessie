package works.nessie.chat

import org.json.JSONObject
import java.time.LocalDate

internal data class PayableDraft(
    val action: String, val supplier: String, val bill: JSONObject, val adjustment: JSONObject = JSONObject(),
    val reference: String = "", val date: String = "", val due: String = "", val currency: String = "",
    val amount: String = "", val receipt: JSONObject? = null, val account: JSONObject? = null,
    val link: Boolean = false, val debit: JSONObject? = null,
) {
    val title get() = if (action == "reversal" && adjustment.optBoolean("allocation")) "detachDebit" else action
    val correction get() = action in listOf("voidBill", "reversal", "reverseCredit")
    val code get() = if (action == "bill") currency else bill.obj("total").text("currency")

    fun allowed(data: JSONObject): Boolean {
        val current = data.obj("selectedBill")
        if (!data.optBoolean("write") || data.obj("supplier").id != supplier || current.id != bill.id ||
            current.optInt("revision") != bill.optInt("revision")) return false
        if (action == "bill") return data.isNull("selectedBill")
        if (current.id.isEmpty()) return false
        if (action == "voidBill") return current.optBoolean("canVoid")
        if (correction) return current.rows("adjustments").any { it.id == adjustment.id && it.optBoolean("canReverse") }
        return current.obj("due").text("amount").toBigDecimalOrNull()?.signum() == 1
    }

    fun command(): JSONObject? {
        if (reference.trim().length !in 1..240) return null
        val result = JSONObject().put("action", action).put("reference", reference.trim())
        val day = if (link) debit?.text("date") ?: return null else date
        if (runCatching { LocalDate.parse(day) }.isFailure) return null
        if (action == "bill") {
            if (due < day || runCatching { LocalDate.parse(due) }.isFailure) return null
            val money = JSONObject().put("currency", code).put("amount", positive(amount) ?: return null)
            return result.put("issuedOn", day).put("dueOn", due).put("supplierId", supplier)
                .put("money", money).put("sourceReceiptId", receipt?.id)
        }
        if (bill.optInt("revision") <= 0 || day < bill.text("issuedOn")) return null
        result.put("date", day).put("expectedRevision", bill.optInt("revision")).put("billId", bill.id)
        if (correction) {
            if (action != "voidBill") result.put("adjustmentId", adjustment.id)
            return result
        }
        val value = positive(if (link) debit?.obj("money")?.text("amount").orEmpty() else amount) ?: return null
        val balance = bill.obj("due").text("amount").toBigDecimalOrNull() ?: return null
        if (value.toBigDecimal() > balance) return null
        result.put("amount", value)
        if (action == "payment") {
            if (link) {
                if (debit == null || debit.obj("money").text("currency") != code) return null
                result.put("existingEntryId", debit.id).put("accountId", debit.text("accountId"))
            } else {
                if (account == null || account.text("currency") != code) return null
                result.put("accountId", account.id)
            }
        }
        return result
    }

    private fun positive(raw: String): String? {
        val scale = recordFinanceScales[code] ?: return null
        return financeDecimal(raw, scale)?.takeIf { it.toBigDecimalOrNull()?.signum() == 1 }
    }
}

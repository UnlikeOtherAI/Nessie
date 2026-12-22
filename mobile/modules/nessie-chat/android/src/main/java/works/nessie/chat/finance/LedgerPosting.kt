package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.time.LocalDate

internal val ledgerSources = listOf("cash_entry", "native_document", "native_settlement", "native_refund",
    "payable_bill", "payable_adjustment")
internal val ledgerSequence = Regex("[1-9][0-9]{0,17}")
internal fun String.ledgerText() = trim().takeIf { it.length in 1..240 }

internal data class LedgerLine(val account: String = "", val side: String = "debit", val amount: String = "")

internal data class LedgerPosting(
    val date: String, val memo: String, val lines: List<LedgerLine>, val kind: String = "manual",
    val priorReason: String = "", val alias: String = "", val separateReason: String = "",
) {
    companion object {
        fun initial(today: String, source: JSONObject?): LedgerPosting {
            val amount = source?.text("postingAmount").orEmpty()
            return LedgerPosting(today, source?.text("label").orEmpty(),
                listOf(LedgerLine(amount = amount), LedgerLine(side = "credit", amount = amount)))
        }
    }

    fun entries(accounts: Set<String>, currency: String, expected: String?): JSONArray? {
        val scale = recordFinanceScales[currency] ?: return null
        if (lines.size !in 2..100) return null
        var debit = BigDecimal.ZERO
        var credit = BigDecimal.ZERO
        val records = JSONArray()
        for (line in lines) {
            if (line.account !in accounts || line.side !in listOf("credit", "debit")) return null
            val amount = financeDecimal(line.amount, scale) ?: return null
            val value = amount.toBigDecimal()
            if (value.signum() <= 0) return null
            if (line.side == "debit") debit += value else credit += value
            records.put(JSONObject().put("accountId", line.account).put("side", line.side).put("amount", amount))
        }
        if (debit.compareTo(credit) != 0 || (expected != null && expected.toBigDecimalOrNull()?.compareTo(debit) != 0)) return null
        return records
    }

    fun command(workspace: JSONObject, source: JSONObject?, matches: List<JSONObject>): JSONObject? {
        val book = workspace.obj("book")
        val prior = source != null && source.text("date") <= book.text("closedThrough")
        val effective = if (source == null || prior) date else source.text("date")
        val journalKind = if (source == null) kind else if (prior) "adjustment" else "manual"
        if (!workspace.optBoolean("canWrite") || runCatching { LocalDate.parse(effective) }.isFailure ||
            effective < book.text("opensOn") || effective <= book.text("closedThrough") ||
            (journalKind == "opening" && effective != book.text("opensOn"))) return null
        val rows = entries(workspace.rows("accounts").map { it.id }.toSet(), book.text("currency"),
            source?.text("postingAmount")) ?: return null
        val command = JSONObject().put("action", "post").put("kind", journalKind).put("date", effective)
            .put("memo", memo.ledgerText() ?: return null).put("lines", rows)
        if (source != null) {
            if (!source.isNull("journalId")) return null
            val detail = JSONObject().put("primary", source.obj("ref"))
            source.optJSONObject("rate")?.let { detail.put("rateId", it.id) }
            if (prior) detail.put("priorPeriod", JSONObject().put("sourceDate", source.text("date"))
                .put("reason", priorReason.ledgerText() ?: return null))
            if (alias == "separate") detail.put("distinctReason", separateReason.ledgerText() ?: return null)
            else if (alias.isNotEmpty()) {
                val row = matches.singleOrNull { it.obj("ref").id == alias && it.isNull("journalId") } ?: return null
                detail.put("aliases", JSONArray().put(row.obj("ref")))
            } else if (matches.isNotEmpty()) return null
            command.put("source", detail)
        }
        return command
    }
}

package works.nessie.chat

import org.json.JSONObject
import java.math.BigDecimal

internal fun payrollAmount(value: String): BigDecimal {
    require(financeDecimal(value, 3, signed = true) == value)
    return value.toBigDecimal()
}

internal fun payrollTotals(rows: List<JSONObject>): Map<Pair<String, String>, BigDecimal> {
    val groups = linkedMapOf<Pair<String, String>, BigDecimal>()
    fun add(kind: String, label: String, amount: BigDecimal) {
        val key = kind to label
        groups[key] = (groups[key] ?: BigDecimal.ZERO) + amount
    }
    for (row in rows) {
        val gross = payrollAmount(row.getString("gross"))
        add("gross", "", gross)
        val lines = row.rows("lines")
        require(lines.isNotEmpty() && lines.size == row.getJSONArray("lines").length())
        for (line in lines) {
            val kind = line.text("kind")
            val amount = payrollAmount(line.getString("amount"))
            require(kind in listOf("earning", "deduction", "employerLiability") && line.text("label").isNotEmpty())
            if (kind != "earning") add(kind, line.text("label"), amount)
        }
        add("net", "", payrollAmount(row.getString("net")))
        add("employerCost", "", gross + payrollAmount(row.getString("employerLiability")))
    }
    return groups
}

internal fun payDirection(entry: JSONObject) = when (payrollAmount(entry.text("net")).signum()) {
    0 -> "paymentNone"
    -1 -> "paymentRecovery"
    else -> "paymentDue"
}

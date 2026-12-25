package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.line(key: String) = cashText("receiptLines.$key")

private data class ReceiptItem(
    val name: String = "",
    val quantity: String = "1",
    val price: String = "",
    val treatment: String = "unknown",
    val basis: String = "exclusive",
    val rate: String = "",
) {
    constructor(row: JSONObject) : this(row.text("description"), row.text("quantity"), row.text("unitPrice"),
        row.text("treatment"), row.text("priceBasis").ifEmpty { "exclusive" }, row.text("rate"))

    fun command(): JSONObject? {
        val units = financeDecimal(quantity, 6) ?: return null
        val amount = financeDecimal(price, 8) ?: return null
        if (name.trim().length !in 1..240 || units.substringBefore(".").length > 12 ||
            units.none { it in '1'..'9' }) return null
        val result = JSONObject().put("description", name.trim()).put("quantity", units).put("unitPrice", amount)
            .put("treatment", treatment).put("priceBasis", "exclusive").put("rate", JSONObject.NULL)
        if (treatment == "standard") {
            val value = financeDecimal(rate, 6) ?: return null
            if (value.toBigDecimal().signum() <= 0 || value.toBigDecimal() > 100.toBigDecimal()) return null
            result.put("rate", value).put("priceBasis", basis)
        }
        return result
    }
}

@Composable
internal fun ReceiptLineEditor(session: PageSession, access: CashReceiptAccess, current: () -> Boolean, refresh: () -> Unit) {
    val rows = remember {
        mutableStateListOf<ReceiptItem>().apply { addAll(access.row.obj("lines").rows("rows").map { ReceiptItem(it) }) }
    }
    val start = remember { rows.toList() }
    FinanceUnsaved(rows.toList() != start)
    for ((index, item) in rows.withIndex()) {
        NessieSection(title = session.line("title")) {
            LineField(session.cashText("description"), item.name) { rows[index] = item.copy(name = it) }
            LineField(session.line("quantity"), item.quantity) { rows[index] = item.copy(quantity = it) }
            LineField(session.line("unitPriceLabel"), item.price) { rows[index] = item.copy(price = it) }
            NessieFormField(session.line("taxTreatment")) {
                val kinds = listOf("standard", "zero", "exempt", "reverse", "unknown")
                NessieSelect(session.cashText("choose"), item.treatment, { rows[index] = item.copy(treatment = it) },
                    kinds.map { NessieOption(it, session.line("tax.$it")) })
            }
            if (item.treatment == "standard") {
                LineField(session.line("rate"), item.rate) { rows[index] = item.copy(rate = it) }
                NessieFormField(session.line("priceBasis")) {
                    NessieSelect(session.cashText("choose"), item.basis, { rows[index] = item.copy(basis = it) },
                        listOf("exclusive", "inclusive").map { NessieOption(it, session.line("price.$it")) })
                }
            }
            NessieButton(session.line("remove"), { rows.removeAt(index) })
        }
    }
    NessiePageMargin {
        NessieButton(session.line("add"), { rows.add(ReceiptItem()) }, enabled = rows.size < 25)
        val lines = rows.mapNotNull { it.command() }
        val command = if (lines.size == rows.size && rows.size <= 25) {
            access.command("setReceiptLines").put("lines", JSONArray(lines))
        } else null
        CashSave(session, session.finance("common.save"), command, current) { refresh() }
    }
}

@Composable
private fun LineField(name: String, value: String, change: (String) -> Unit) {
    NessieFormField(name, isRequired = true) { NessieTextField(value, change, name) }
}

@Composable
internal fun ReceiptLines(session: PageSession, evidence: JSONObject, money: JSONObject) {
    val rows = evidence.rows("rows")
    if (rows.isEmpty()) return
    fun amount(value: String) = financeAmount(money, session.copy.locale, value)
    NessieSection(title = session.line("title")) {
        for (row in rows) {
            val basis = row.text("priceBasis").ifEmpty { "exclusive" }
            val price = row.text("quantity") + " × " + row.text("unitPrice") + " · " + session.line("price.$basis")
            val tax = session.line("tax." + row.text("treatment"))
            val rate = if (row.isNull("rate")) "" else " · " + row.text("rate") + "%"
            NessieListRow(row.text("description"), subtitle = "$price · $tax$rate")
            NessieValueRow(session.cashText("net"), amount(row.text("netAmount")))
            if (!row.isNull("taxAmount")) NessieValueRow(session.cashText("vatAmount"), amount(row.text("taxAmount")))
            NessieValueRow(session.cashText("amount"), amount(row.text("grossAmount")))
        }
        if (!evidence.isNull("total")) NessieValueRow(session.statement("total"), amount(evidence.text("total")))
    }
}

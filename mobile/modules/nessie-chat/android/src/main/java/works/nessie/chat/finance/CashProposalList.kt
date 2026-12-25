package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

private val cashActions = mapOf("account" to "open_account", "entry" to "post_entry", "transfer" to "transfer",
    "reverseEntry" to "reverse_entry")

private fun matchesEffect(row: JSONObject, area: String, entry: String?): Boolean {
    val review = row.obj("review")
    val command = review.obj("command")
    val action = command.text("action")
    val movements = review.optJSONArray("movements") ?: return false
    val lines = movements.rows()
    if (action !in cashActions || row.text("operation") != "finance.cash." + cashActions[action] ||
        lines.size > 3 || lines.size != movements.length() ||
        lines.any { it.text("accountName").isEmpty() || it.obj("money").text("amount").isEmpty() }) return false
    if (row.text("status") == "completed") {
        val receipt = row.obj("receipt")
        if (receipt.text("key") != row.id || !financeId(receipt.text("resultId"))) return false
    } else if (!row.isNull("receipt")) return false
    if (entry != null) return action == "reverseEntry" && command.text("entryId") == entry && lines.isNotEmpty()
    if (area == "accounts") return action == "account" && !review.isNull("opening")
    return (action == "entry" && lines.size == 1) || (action == "transfer" && lines.size >= 2)
}

@Composable
internal fun CashProposalList(
    session: PageSession, area: String, permitted: Boolean, current: () -> Boolean, refresh: () -> Unit, entry: String? = null,
) {
    val query = if (entry == null) mapOf("kind" to area) else mapOf("kind" to "transaction", "id" to entry)
    FinanceProposalFeed(session, clientsQuery("cash/effect-proposals", query), session.finance("cashEffects.approvals"),
        session.uri.getQueryParameter("proposal"), current, refresh, { matchesEffect(it, area, entry) }, { permitted },
        label = { row ->
            val command = row.obj("review").obj("command")
            val title = session.cashText("action." + command.text("action"))
            listOf(title, command.text("name"), command.text("description")).filter { it.isNotEmpty() }.joinToString(" · ")
        }, open = { session.open(requireNotNull(session.uri.path) + "?proposal=" + it) }) { row, valid ->
        CashEffectReview(session, row, valid)
    }
}

@Composable
internal fun CashEffectReview(session: PageSession, row: JSONObject, valid: () -> Boolean) {
    val review = row.obj("review")
    val command = review.obj("command")
    val action = command.text("action")
    val locale = session.copy.locale
    if (action == "transfer") NessiePageMargin { NessieNotice(session.finance("cashEffects.transferOnly")) }
    NessieSection {
        review.optJSONObject("opening")?.let {
            NessieValueRow(session.cashText("name"), it.text("name"))
            NessieValueRow(session.cashText("date"), financeDay(it.text("date"), locale))
            NessieValueRow(session.cashText("opening"), financeAmount(it.obj("money"), locale))
        }
        if (!command.isNull("description")) NessieValueRow(session.cashText("description"), command.text("description"))
        for (field in listOf("supplier", "category")) {
            if (!review.isNull(field)) NessieValueRow(session.cashText(field), review.obj(field).text("name"))
        }
        if (action == "voidReceipt") {
            val receipt = review.obj("receiptSource")
            NessieValueRow(session.cashText("receipt"), receipt.text("label"))
            NessieValueRow(session.cashText("amount"), financeAmount(receipt.obj("money"), locale))
            NessieValueRow(session.cashText("date"), financeDay(receipt.text("date"), locale))
            NessieValueRow(session.cashText("reason"), command.text("reason"))
        }
    }
    val rows = review.rows("movements")
    if (rows.isNotEmpty()) NessieSection(title = session.finance("menu.transactions")) {
        for (line in rows) {
            val kind = when (line.text("role")) {
                "transferOut", "transferIn" -> "transfer"
                "fee" -> "transferFee"
                else -> line.text("role")
            }
            val detail = listOf(financeDay(line.text("date"), locale), session.cashText("kind." + kind),
                financeAmount(line.obj("money"), locale)).joinToString(" · ")
            if (financeId(line.text("sourceId"))) {
                NessieListRow(line.text("accountName"), subtitle = detail, accessory = NessieRowAccessory.Chevron,
                    onClick = { if (valid()) session.open(CASH_ROOT + "transactions/" + line.text("sourceId")) })
            } else NessieListRow(line.text("accountName"), subtitle = detail)
        }
    }
    row.optJSONObject("receipt")?.let {
        val area = when (action) { "account" -> "accounts"; "voidReceipt" -> "receipts"; else -> "transactions" }
        NessiePageMargin {
            NessieButton(session.finance("cashEffects.savedRecord"), {
                if (valid()) session.open(CASH_ROOT + area + "/" + it.text("resultId"))
            })
        }
    }
}

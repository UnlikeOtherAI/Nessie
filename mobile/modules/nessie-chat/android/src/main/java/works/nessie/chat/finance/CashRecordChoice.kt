package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CashRecordChoice(
    session: PageSession, field: String, area: String, selected: JSONObject?, enabled: Boolean,
    required: Boolean = false, exclude: String? = null, currency: String? = null, change: (JSONObject?) -> Unit,
) {
    var search by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(1) }
    val actions = rememberActions()
    val label = session.cashText(field)
    NessieFormField(label, isRequired = required) {
        key(area, page, search, exclude, currency) {
            FinanceRead(session, actions, {
                val filters = mutableMapOf("search" to search)
                if (area == "accounts") {
                    filters["activeOnly"] = "true"
                    if (currency != null) filters["currency"] = currency
                }
                session.cashPage(area, page, filters)
            }) { data, valid ->
                val choices = data.rows("rows").filter {
                    it.id != exclude && !it.optBoolean("archived") &&
                        (area != "receipts" || (it.isNull("payableBill") && if (it.has("receiptStatus"))
                            it.text("receiptStatus") == "unposted" else !it.optBoolean("matched") && it.isNull("reversedById")))
                }
                val options = mutableListOf(NessieOption("", session.cashText(if (required) "choose" else "none")))
                if (selected != null && choices.none { it.id == selected.id }) {
                    options.add(NessieOption(selected.id, selected.text("title")))
                }
                for (row in choices) {
                    val amount = if (row.has("amount")) financeAmount(row, session.copy.locale) else ""
                    val date = financeDay(row.text("date"), session.copy.locale)
                    options.add(NessieOption(row.id, listOf(row.text("title"), date, amount).filter { it.isNotEmpty() }.joinToString(" · ")))
                }
                NessieSelect(session.cashText("choose"), selected?.id.orEmpty(), { id ->
                    if (enabled && valid()) change(choices.firstOrNull { it.id == id })
                }, options, enabled = enabled)
                if (page > 1 || page * 25 < data.getInt("total")) {
                    NessiePager(page, page * 25 < data.getInt("total"),
                        { if (enabled && valid()) { page--; change(null) } },
                        { if (enabled && valid()) { page++; change(null) } })
                }
            }
        }
        var query by remember { mutableStateOf("") }
        CashChoiceSearch(session, query, { query = it.take(160) }, enabled) {
            search = query.trim()
            page = 1
            change(null)
        }
    }
}

@Composable
private fun CashChoiceSearch(
    session: PageSession, query: String, update: (String) -> Unit, enabled: Boolean, search: () -> Unit,
) {
    var showing by remember { mutableStateOf(false) }
    NessieDisclosure(session.cashText("search"), showing, { showing = it }, detail = query.takeIf { it.isNotEmpty() }) {
        NessieTextField(query, update, session.cashText("search"), enabled = enabled)
        NessieButton(session.cashText("search"), { search(); showing = false }, fullWidth = true, enabled = enabled)
    }
}

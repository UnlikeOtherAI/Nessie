package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

// Summarise the applied route, never edits still waiting for Search.
internal fun financeFilterDetail(vararg parts: String?) =
    parts.filterNotNull().filter(String::isNotEmpty).joinToString(" · ").takeIf(String::isNotEmpty)

internal fun PageSession.filterPeriod(from: String?, until: String?): String? = when {
    from != null && until != null -> financeDay(from, copy.locale) + " – " + financeDay(until, copy.locale)
    from != null -> cashText("from") + " " + financeDay(from, copy.locale)
    until != null -> cashText("to") + " " + financeDay(until, copy.locale)
    else -> null
}

@Composable
internal fun FinanceCashFilters(
    session: PageSession, route: CashLocation, page: JSONObject, open: (String) -> Unit,
) {
    var showing by remember { mutableStateOf(false) }
    var values by remember(route) {
        val fields = (route.params - "page").toMutableMap()
        if (route.area == "receipts" && "status" !in fields) {
            fields["status"] = page.text("selectedReceiptStatus").ifEmpty { "all" }
        }
        mutableStateOf<Map<String, String>>(fields)
    }
    fun change(key: String, value: String) { values = values + (key to value) }
    val params = route.params
    val status = params["status"] ?: page.text("selectedReceiptStatus")
    val detail = financeFilterDetail(
        status.takeIf { it in listOf("unposted", "posted", "voided") }?.let { session.cashText(it) },
        session.filterPeriod(params["since"], params["until"]),
        params["categoryId"]?.let { session.finance("cashLabels.category") },
        params["tagId"]?.let { session.finance("cashLabels.tag") },
        params["schedule"]?.let { session.finance("menu.schedules") }, params["search"],
    )
    NessiePageMargin {
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }, detail = detail) {
            NessieTextField(values["search"].orEmpty(), { change("search", it.take(160)) }, session.cashText("search"))
            if (route.area == "receipts") {
                val choices = listOf("unposted", "posted", "voided").map { NessieOption(it, session.cashText(it)) }
                NessieFormField(session.cashText("status")) {
                    NessieSelect(session.cashText("choose"), values["status"].orEmpty(), { change("status", it) },
                        listOf(NessieOption("all", session.finance("cashReports.allEntries"))) + choices)
                }
            }
            val since = values["since"].orEmpty()
            val until = values["until"].orEmpty()
            if (route.area == "transactions" || route.account != null || "since" in route.params || "until" in route.params) {
                FinanceDayInput(session, session.cashText("from"), since, { change("since", it) }, required = false)
                FinanceDayInput(session, session.cashText("to"), until, { change("until", it) }, required = false)
            }
            if (route.area == "transactions") {
                page.text("scheduleName").takeIf { it.isNotEmpty() }?.let { NessieNotice(it) }
                FinanceRead(session, rememberActions(), {
                    val rows = session.financeRead("cash/labels").getJSONArray("labels").rows()
                    require(rows.all { financeId(it.id) })
                    rows
                }) { rows, valid ->
                    for (group in listOf("category", "tag")) {
                        val key = group + "Id"
                        CashLabelChoice(session, group, rows, values[key].orEmpty()) { if (valid()) change(key, it) }
                    }
                }
            }
            NessieButton(session.cashText("search"), { open(clientsQuery(route.path, values)) },
                enabled = until.isEmpty() || since <= until, fullWidth = true)
            NessieButton(session.finance("operations.audit.clearFilters"), {
                val statusFilter = "all".takeIf { route.area == "receipts" }
                open(clientsQuery(route.path, mapOf("entityId" to params["entityId"], "status" to statusFilter)))
            }, fullWidth = true)
        }
    }
}

@Composable
private fun CashLabelChoice(
    session: PageSession, group: String, rows: List<JSONObject>, value: String, change: (String) -> Unit,
) {
    val labels = rows.filter { it.text("group") == group }
    if (labels.isEmpty() && value.isEmpty()) return
    val all = session.finance(if (group == "tag") "cashLabels.allTags" else "cashLabels.allCategories")
    val options = mutableListOf(NessieOption("", all))
    if (value.isNotEmpty() && labels.none { it.id == value }) {
        options.add(NessieOption(value, session.finance("cashLabels.unavailableLabel")))
    }
    for (row in labels) {
        val kind = row.text("kind")
        val details = listOf(row.text("name"), if (kind.isEmpty()) "" else session.finance("cashLabels." + kind),
            if (row.optBoolean("archived")) session.cashText("archived") else "")
        options.add(NessieOption(row.id, details.filter { it.isNotEmpty() }.joinToString(" · ")))
    }
    NessieFormField(session.finance("cashLabels." + group)) {
        NessieSelect(all, value, change, options)
    }
}

@Composable
internal fun FinanceDayInput(
    session: PageSession, label: String, value: String, change: (String) -> Unit, required: Boolean = true,
    enabled: Boolean = true,
) {
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false } }
    NessieFormField(label, isRequired = required) {
        val day = runCatching { format.parse(value) }.getOrNull() ?: Date()
        if (value.isEmpty()) {
            NessieButton(session.cashText("choose"), { change(format.format(day)) }, fullWidth = true, enabled = enabled)
        } else {
            LocalDateTimeRow(session.copy, label, day, { if (enabled) change(format.format(it)) })
            if (!required) NessieButton(session.cashText("none"), { change("") }, enabled = enabled)
        }
    }
}

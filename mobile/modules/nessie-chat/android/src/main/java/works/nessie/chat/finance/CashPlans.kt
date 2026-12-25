package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.planAction(key: String) = cashText(if (key == "use") "template.use" else "action.$key")

internal class CashPlanAddress(val session: PageSession) {
    val area = session.uri.pathSegments[3]
    val template = area == "templates"
    val id = session.uri.pathSegments.getOrNull(4)?.takeIf(::financeId)?.lowercase()
    val edit = session.uri.pathSegments.lastOrNull()?.takeIf { session.uri.pathSegments.contains("edit") }
    val path = CASH_ROOT + area + id?.let { "/$it" }.orEmpty()
    val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
    val page = params["page"]?.toIntOrNull() ?: 1

    suspend fun read(): JSONObject {
        val fields = mutableMapOf<String, String>()
        if (id != null) fields[if (template) "templateId" else "scheduleId"] = id
        else {
            params["search"]?.let { fields["search"] = it }
            params["account"]?.let { fields["accountId"] = it }
        }
        val data = session.cashPage(area, page, fields)
        if (edit == "schedule" && fields.containsKey("accountId")) {
            return session.cashPage("transactions", filters = mapOf("accountId" to fields.getValue("accountId")))
        }
        val type = if (template) "template" else "schedule"
        require(data.rows("rows").all { (id == null || it.id == id) && it.has(type) && financeId(it.text("accountId")) })
        return data
    }

    fun options(row: JSONObject, write: Boolean): List<String> {
        if (!write) return emptyList()
        if (id == null) return listOf(if (template) "createTemplate" else "schedule")
        if (template) {
            if (row.optBoolean("archived")) return emptyList()
            val options = listOf("editTemplate", "archiveTemplate")
            return if (row.obj("template").optBoolean("unavailable")) options else listOf("use") + options
        }
        if (row.isNull("nextDate")) return emptyList()
        val schedule = row.obj("schedule")
        val active = listOf("editSchedule", "pauseSchedule", "skipSchedule", "stopSchedule")
        return when (schedule.text("state")) {
            "paused" -> listOf("resumeSchedule", "editSchedule", "stopSchedule")
            "active" -> if (row.text("nextDate") <= schedule.text("today")) listOf("postScheduled") + active else active
            else -> emptyList()
        }
    }

    fun status(row: JSONObject): String {
        val saved = row.obj("template")
        val schedule = row.obj("schedule")
        val state = schedule.text("state")
        return session.cashText(when {
            template && row.optBoolean("archived") -> "template.archived"
            template && saved.optBoolean("unavailable") -> "template.unavailableDefaults"
            template -> "template." + saved.text("kind")
            state == "active" && !row.isNull("nextDate") && row.text("nextDate") <= schedule.text("today") -> "schedule.due"
            else -> "schedule.$state"
        })
    }
}

@Composable
internal fun CashPlans(session: PageSession) {
    val actions = rememberActions()
    val address = remember(session.route.address) { CashPlanAddress(session) }
    FinanceScreen(session, session.finance("menu." + address.area), actions) {
        FinanceRead(session, actions, { address.read() }) { data, valid ->
            val record = if (address.id == null) JSONObject() else data.rows("rows").firstOrNull() ?: JSONObject()
            val options = address.options(record, data.optBoolean("write"))
            val open: (String) -> Unit = { if (valid()) session.open(it) }
            when {
                address.id != null && record.id.isEmpty() -> NessiePageMargin { NessieNotice(session.cashText("recordMissing")) }
                address.edit != null -> {
                    if (address.edit in options) {
                        CashPlanEditor(address, address.edit, record, data.optJSONObject("selectedAccount"), valid, actions::refresh)
                    } else NessieErrorState(session.cashText(if (data.optBoolean("write")) "conflict" else "denied"),
                        onRetry = actions::refresh)
                }
                else -> {
                    if (address.id != null) PlanFacts(address, record)
                    for (action in options) NessiePageMargin {
                        NessieButton(session.planAction(action), {
                            val path = address.path + "/edit/" + action
                            open(if (address.params.isEmpty()) path else clientsQuery(path, address.params))
                        }, fullWidth = true)
                    }
                    if (address.id == null) PlanList(address, data, open)
                    else if (!address.template) {
                        ScheduleProposals(session, record, "postScheduled" in options, valid, actions::refresh)
                        PlanHistory(address, data.obj("scheduleHistory"), open)
                    }
                }
            }
        }
    }
}

@Composable
private fun PlanList(address: CashPlanAddress, data: JSONObject, open: (String) -> Unit) {
    val session = address.session
    var search by remember { mutableStateOf(address.params["search"].orEmpty()) }
    val filtered = "account" in address.params || "search" in address.params
    val detail = financeFilterDetail(data.obj("selectedAccount").text("title"), address.params["search"])
    var showing by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }, detail = detail) {
            NessieFormField(session.cashText("search")) {
                NessieTextField(search, { search = it }, session.cashText("search"))
            }
            data.optJSONObject("selectedAccount")?.let { NessieValueRow(session.cashText("account"), it.text("title")) }
            NessieButton(session.cashText("search"), {
                val fields = (address.params - "page" + ("search" to search)).filterValues(String::isNotEmpty)
                open(if (fields.isEmpty()) address.path else clientsQuery(address.path, fields))
            }, enabled = search.length <= 160)
            NessieButton(session.finance("operations.audit.clearFilters"), {
                open(clientsQuery(address.path, "entityId" to address.params["entityId"].orEmpty()))
            })
        }
    }
    val rows = data.rows("rows")
    if (rows.isEmpty()) NessiePageMargin {
        val empty = if (filtered) "schedule.inventoryEmpty" else "schedule.firstEmpty"
        NessieNotice(session.cashText(if (address.template) "template.empty" else empty))
    } else NessieSection {
        for (row in rows) {
            val amount = if (row.isNull("amount")) "" else financeAmount(row, session.copy.locale)
            val parts = listOf(row.text("account"), amount, row.text("nextDate"), address.status(row))
            NessieListRow(row.text("title"), subtitle = parts.filter(String::isNotEmpty).joinToString(" · "),
                accessory = NessieRowAccessory.Chevron, onClick = { open(address.path + "/" + row.id) })
        }
    }
    PlanPager(address, data, open)
}

@Composable
private fun PlanFacts(address: CashPlanAddress, row: JSONObject) {
    val session = address.session
    NessieSection(title = row.text("title")) {
        NessieValueRow(session.cashText("status"), address.status(row))
        NessieValueRow(session.cashText("account"), row.text("account"))
        if (!row.isNull("destinationId")) NessieValueRow(session.cashText("destination"), row.text("transferAccount"))
        if (!row.isNull("amount")) NessieValueRow(session.cashText("amount"), financeAmount(row, session.copy.locale))
        if (address.template) {
            val saved = row.obj("template")
            NessieValueRow(session.cashText("description"), saved.text("description"))
            if (!saved.isNull("supplier")) NessieValueRow(session.cashText("supplier"), saved.text("supplier"))
            if (!row.isNull("reference")) NessieValueRow(session.cashText("category"), row.text("reference"))
        } else {
            val schedule = row.obj("schedule")
            val dates = schedule.optJSONArray("nextDates")
            NessieValueRow(session.cashText("unit"), row.optInt("interval").toString() + " · " + session.cashText(row.text("unit")))
            NessieValueRow(session.cashText("schedule.timeZone"), schedule.text("timeZone"))
            if (dates != null && dates.length() > 0) {
                NessieValueRow(session.cashText("schedule.occurrences"), (0 until dates.length()).joinToString(" · ") { dates.optString(it) })
            }
            if (!row.isNull("nextDate") && !schedule.isNull("remaining")) {
                NessieValueRow(session.cashText("schedule.remaining"), schedule.optInt("remaining").toString())
            }
            if (!schedule.isNull("endsOn")) NessieValueRow(session.cashText("endsOn"), schedule.text("endsOn"))
            if (!row.isNull("receivedAmount")) {
                val money = JSONObject().put("currency", row.text("destinationCurrency")).put("amount", row.text("receivedAmount"))
                NessieValueRow(session.cashText("receivedAmount"), financeAmount(money, session.copy.locale))
            }
            if (!row.isNull("feeAmount")) {
                NessieValueRow(session.cashText("feeAmount"), financeAmount(row, session.copy.locale, row.text("feeAmount")))
            }
        }
    }
}

@Composable
private fun PlanHistory(address: CashPlanAddress, data: JSONObject, open: (String) -> Unit) {
    val session = address.session
    val rows = data.rows("rows")
    NessieSection(title = session.cashText("schedule.history")) {
        if (rows.isEmpty()) NessieNotice(session.cashText("schedule.historyEmpty"))
        for (item in rows) {
            val detail = item.text("date") + " · " + financeAmount(item, session.copy.locale)
            if (financeId(item.text("entryId"))) {
                NessieListRow(item.text("title"), subtitle = detail, accessory = NessieRowAccessory.Chevron,
                    onClick = { open(CASH_ROOT + "transactions/" + item.text("entryId")) })
            } else NessieListRow(item.text("title"), subtitle = detail + " · " + session.cashText("schedule.skipped"))
        }
    }
    PlanPager(address, data, open)
}

@Composable
private fun PlanPager(address: CashPlanAddress, data: JSONObject, open: (String) -> Unit) {
    val page = address.page
    fun jump(next: Int) = open(clientsQuery(address.path, address.params + ("page" to next.toString())))
    NessiePageMargin { NessiePager(page, page * 25 < data.optInt("total"), { jump(page - 1) }, { jump(page + 1) }) }
}

@Composable
private fun ScheduleProposals(
    session: PageSession, row: JSONObject, allowed: Boolean, current: () -> Boolean, refresh: () -> Unit,
) {
    fun accepts(item: JSONObject): Boolean {
        val review = item.obj("review")
        return item.text("operation") == "finance.cash.post_scheduled" && review.text("scheduleId") == row.id &&
            review.obj("money").text("amount").isNotEmpty() && review.text("dueDate").isNotEmpty()
    }
    fun approve(item: JSONObject): Boolean {
        val review = item.obj("review")
        return allowed && review.optInt("revision", -1) == row.obj("schedule").optInt("revision") &&
            review.text("dueDate") == row.text("nextDate")
    }
    FinanceProposalFeed(session, "cash/schedules/" + row.id + "/proposals", session.cashText("action.postScheduled"),
        session.uri.getQueryParameter("proposal"), current, refresh, ::accepts, ::approve,
        label = { it.obj("review").text("description") },
        open = { session.open(session.uri.path + "?proposal=" + it) }) { item, valid ->
        val review = item.obj("review")
        NessieSection(title = review.text("description")) {
            NessieValueRow(session.cashText("date"), review.text("dueDate"))
            NessieValueRow(review.text("accountName"), financeAmount(review.obj("money"), session.copy.locale))
            review.optJSONObject("transfer")?.let { transfer ->
                NessieValueRow(transfer.text("accountName"), financeAmount(transfer.obj("received"), session.copy.locale))
                if (!transfer.isNull("fee")) NessieValueRow(session.cashText("feeAmount"),
                    financeAmount(transfer.obj("fee"), session.copy.locale))
            }
            val id = item.obj("receipt").text("resultId")
            if (item.text("status") == "completed" && financeId(id)) {
                NessieListRow(session.cashText("schedule.transactions"), accessory = NessieRowAccessory.Chevron,
                    onClick = { if (valid()) session.open(CASH_ROOT + "transactions/" + id) })
            } else if (item.text("status") == "pending" && !approve(item)) NessieNotice(session.cashText("conflict"))
        }
    }
}

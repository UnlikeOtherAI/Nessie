package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.text.SimpleDateFormat
import java.util.Locale
import works.nessie.ui.*

internal fun PageSession.timeText(key: String, vararg args: Pair<String, Any?>) = finance("payrollTime.$key", *args)
private fun PageSession.range(row: JSONObject) =
    financeDay(row.text("startOn"), copy.locale) + " – " + financeDay(row.text("endOn"), copy.locale)

private fun PageSession.timeQuery(): Map<String, String> =
    listOf("period", "person", "department").mapNotNull { key ->
        uri.getQueryParameter(key)?.let { key to it }
    }.toMap()

private suspend fun PageSession.timePage(path: String, own: Boolean): JSONObject {
    val filters = timeQuery()
    require(filters.values.all(::financeId) && (!own || "department" !in filters))
    val search = filters.entries.joinToString("&") { it.key + "=" + it.value }
    val page = financeRead(path + if (search.isEmpty()) "" else "?$search")
    require(page.opt("own") == own && page.opt("manager") is Boolean && page.opt("periods") is JSONArray &&
        page.opt("people") is JSONArray && page.rows("periods").all { financeId(it.id) })
    val period = page.optJSONObject("period")
    require(filters["period"] == null || period?.id == filters["period"])
    if (period != null) require(financeId(period.id) && period.getInt("version") > 0 &&
        period.opt("locked") is Boolean && period.text("endOn") >= period.text("startOn"))
    require(page.rows("people").all { person ->
        financeId(person.id) && (filters["person"] == null || person.id == filters["person"]) &&
            person.rows("terms").all { financeId(it.id) }
    })
    return page
}

@Composable
internal fun FinanceTime(session: PageSession) {
    val own = session.uri.path == EMPLOYEE
    val endpoint = if (own) "me/time" else "payroll/time"
    val actions = rememberActions()
    val context = LocalContext.current
    val operation = remember { FinanceOperation(context, session.route) }
    FinanceScreen(session, session.timeText("title"), actions) {
        FinanceRead(session, actions, { session.timePage(endpoint, own) }) { page, current ->
            val period = page.optJSONObject("period")
            if (period == null) {
                NessieEmptyState(session.timeText("noPeriod"))
                return@FinanceRead
            }
            val manager = !own && page.getBoolean("manager")
            val open = !period.getBoolean("locked")
            val people = page.rows("people")
            val person = people.firstOrNull { it.id == session.uri.getQueryParameter("person") }
                ?: people.singleOrNull()?.takeIf { own }
            val leave = financeLeave()
            fun move(id: String, target: String? = null) {
                if (!current() || actions.busy != null) return
                val url = session.uri.buildUpon().clearQuery()
                if (own) url.appendQueryParameter("tab", "time")
                for (key in listOf("department", "entityId")) {
                    session.uri.getQueryParameter(key)?.let { url.appendQueryParameter(key, it) }
                }
                url.appendQueryParameter("period", id)
                if (target != null) url.appendQueryParameter("person", target)
                leave { session.open(url.toString()) }
            }
            NessiePageMargin {
                NessieFormField(session.timeText("period")) {
                    NessieSelect(session.finance("cash.choose"), period.id, { move(it) },
                        page.rows("periods").map { NessieOption(it.id, session.range(it)) }, enabled = actions.busy == null)
                }
            }
            if (!open) NessiePageMargin {
                NessieNotice(session.timeText("locked", "period" to session.range(period)))
                if (!own) NessieButton(session.timeText("openRun"), {
                    if (current()) session.open("/finance/live/payroll/runs/" + period.id)
                })
            }
            if (manager && open) NessiePageMargin {
                NessieButton(session.timeText("import"), {
                    if (current()) session.open("/finance/live/payroll/runs/" + period.id + "/import?kind=hours")
                }, fullWidth = true)
            }
            if (person == null) {
                if (people.isEmpty()) NessieEmptyState(session.timeText("noPeople"))
                for (row in people) TimeSummary(session, row) { move(period.id, row.id) }
            } else key(person.id, period.id, period.getInt("version")) {
                val canEdit = open && (manager || own)
                var failed by remember { mutableStateOf(false) }
                val ready = actions.busy == null && !failed
                fun send(command: JSONObject) {
                    if (!canEdit || !current() || !ready) return
                    command.put("employeeId", person.id).put("periodId", period.id).put("version", period.getInt("version"))
                    actions.submitRecovering("time", { error ->
                        failed = true
                        if ((error as? PageFailure)?.detail?.text("code") == "FINANCE_PAYROLL_TIME_DEPARTMENT_CHANGE")
                            session.timeText("departmentChange") else session.timeText("error")
                    }) {
                        operation.submit(session, endpoint, command, current) { financeId(it.id) }
                        actions.refresh()
                    }
                }
                if (failed) NessiePageMargin {
                    NessieButton(session.timeText("refresh"), { actions.clearError(); actions.refresh() }, fullWidth = true)
                }
                TimePerson(session, person, period, own, canEdit, ready, ::send)
                if (!own) NessiePageMargin {
                    NessieButton(session.timeText("terms"), {
                        if (current()) session.open("/finance/live/payroll/people/" + person.id + "?tab=contract")
                    }, fullWidth = true)
                }
            }
        }
    }
}

private fun List<JSONObject>.total(field: String) = fold(BigDecimal.ZERO) { sum, item ->
    sum + (item.text(field).toBigDecimalOrNull() ?: BigDecimal.ZERO)
}.stripTrailingZeros().toPlainString()

@Composable
private fun TimeSummary(session: PageSession, person: JSONObject, choose: () -> Unit) {
    val days = person.rows("days")
    val status = when {
        days.isEmpty() -> "empty"
        days.any { it.text("state") == "entered" } -> "entered"
        days.any { it.text("state") == "confirmed" } -> "confirmed"
        else -> "approved"
    }
    NessieSection {
        NessieListRow(session.timeText("person") + " " + person.text("number"), subtitle = session.timeText(status),
            accessory = NessieRowAccessory.Chevron, onClick = choose)
        val hours = days.map { it.obj("hours") }
        NessieValueRow(session.timeText("normal"), hours.total("normalHours"))
        val extras = hours.flatMap { it.rows("extraHours") }
        for (kind in person.rows("terms").flatMap { it.obj("rates").rows("extra") }.map { it.text("kind") }.distinct()) {
            NessieValueRow(kind, extras.filter { it.text("kind") == kind }.total("hours"))
        }
        for (effect in listOf("paid", "unpaid")) {
            val leave = days.map { it.obj("leave") }.filter { it.text("effect") == effect }
            NessieValueRow(session.timeText(effect), leave.total("days"))
        }
    }
}

@Composable
private fun TimePerson(
    session: PageSession, person: JSONObject, period: JSONObject, own: Boolean,
    canEdit: Boolean, ready: Boolean, send: (JSONObject) -> Unit,
) {
    val days = person.rows("days")
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false } }
    var date by remember { mutableStateOf(days.lastOrNull()?.text("date") ?: period.text("startOn")) }
    NessieSectionHeader(session.timeText("person") + " " + person.text("number"))
    if (days.isEmpty()) NessiePageMargin { NessieNotice(session.timeText("empty")) }
    for (day in days) {
        val hours = day.obj("hours")
        val leave = day.optJSONObject("leave")
        NessieSection(title = financeDay(day.text("date"), session.copy.locale)) {
            NessieValueRow(session.timeText("normal"), hours.text("normalHours"))
            for (extra in hours.rows("extraHours")) NessieValueRow(extra.text("kind"), extra.text("hours"))
            if (leave != null) {
                val label = listOf(leave.text("days"), leave.text("reason")).filter { it.isNotBlank() }.joinToString(" · ")
                NessieValueRow(session.timeText(leave.text("effect")), label)
            }
            NessieValueRow(session.timeText("state"),
                session.timeText(day.text("state")) + " · " + session.copy.date(day.text("changedAt")))
        }
    }
    if (!canEdit) return
    NessiePageMargin {
        val earliest = runCatching { format.parse(period.text("startOn")) }.getOrNull() ?: return@NessiePageMargin
        val last = runCatching { format.parse(period.text("endOn")) }.getOrNull() ?: return@NessiePageMargin
        val selected = runCatching { format.parse(date) }.getOrNull() ?: earliest
        LocalDateTimeRow(session.copy, session.timeText("date"), selected,
            { if (ready) date = format.format(it) }, min = earliest, max = last)
        val term = person.rows("terms").firstOrNull {
            it.text("effectiveOn") <= date && (it.isNull("until") || it.text("until") > date)
        }
        if (term == null) NessieNotice(session.timeText("noTerms"))
        else key(date, term.id) {
            TimeDayEditor(session, period.text("currency"), term, date, days.firstOrNull { it.text("date") == date },
                own, ready, send)
        }
        if (days.any { if (own) it.text("state") == "entered" else it.text("state") != "approved" }) {
            NessieButton(session.timeText(if (own) "confirm" else "approve"), {
                send(JSONObject().put("action", if (own) "confirm" else "prepare"))
            }, variant = NessieButtonVariant.Primary, fullWidth = true, enabled = ready)
        }
    }
}

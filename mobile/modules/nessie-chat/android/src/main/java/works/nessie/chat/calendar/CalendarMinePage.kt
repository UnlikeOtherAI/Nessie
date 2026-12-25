package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import org.json.JSONObject
import java.util.Calendar
import java.util.Date
import works.nessie.ui.*

internal const val TEAM_WEEK = "/api/v1/comms/calendar/team-week"
internal const val SCHEDULE = "/api/v1/comms/calendar/schedule"
internal const val LINKED = "/api/v1/comms/calendar/linked"

/** How long time set aside for a ticket starts as, and how far ahead a free hour for it is looked for. */
private const val TICKET_MINUTES = 60
private const val LOOK_AHEAD_DAYS = 28
private const val LATER_SHOWN = 8

/**
 * Mine: the person's own days, from every source they have, with what is still
 * waiting for a place in them: shifts to answer first, then open tickets.
 */
@Composable
internal fun CalendarMinePage(session: PageSession) {
    val actions = rememberActions()
    val clock = remember(session.copy) { PlanClock(session) }
    val now = rememberPlanNow()
    val query = session.clientsQueryValues()
    val range = PlanRange.of(query, "day")
    val user = session.route.user
    val path = clientsQuery(TEAM_WEEK, mapOf("from" to wireTime(range.first), "to" to wireTime(range.end), "people" to user))
    val read = readPage(path, actions.version) { session.get(path) }
    val aheadPath = clientsQuery(LINKED, mapOf("person" to user, "when" to "ahead", "limit" to "100"))
    val ahead = readPage(aheadPath, actions.version) { session.get(aheadPath) }
    val tickets = readPage("calendar-own-tickets", actions.version) {
        session.page("/api/v1/tasks?assignee=me").rows("data")
    }
    var starting by remember { mutableStateOf<PlanForm?>(null) }
    var connected by remember(path) { mutableStateOf<PlanEntry?>(null) }
    KeepPlanFresh(session, path, read, actions, starting != null)

    val week = read.value
    val entries = remember(week, now) {
        week?.let { ownPlan(it, session.plan("untitled"), session.plan("kind.busy"), session.plan("kind.off"), now) }.orEmpty()
    }
    val self = week?.rows("people")?.firstOrNull { it.optBoolean("self") }
    val people = week?.rows("roster").orEmpty()
    fun change(values: Map<String, String?>) = session.open(clientsQuery("/calendar", query + ("tab" to "mine") + values))
    fun open(entry: PlanEntry) {
        if (entry.address != null) session.open(entry.address) else connected = entry
    }
    fun begin(day: Date?) {
        val span = nextPlanSpan("event", now)
        val start = if (day == null || planDayKey(day) == planDayKey(now)) span.start else day.atPlanHour(9)
        starting = PlanForm("event", "mine", start, Date(start.time + 3_600_000))
    }
    /** The next free hour from now, or from the day on screen when that is later. */
    fun planTicket(ticket: JSONObject) {
        val from = maxOf(range.first, now)
        val gap = nextGap(entries, self?.optJSONObject("workingHours"), from, LOOK_AHEAD_DAYS, TICKET_MINUTES)
            ?: startOfPlanDay(from).plusPlanDays(1).let { CalendarInterval(it.atPlanHour(9), it.atPlanHour(10)) }
        val title = ticket.text("title").ifEmpty { session.plan("untitled") }
        starting = PlanForm("block", "mine", gap.start, gap.end, title = title, ticket = PlanTicket(ticket.id, title),
            project = ticket.text("projectId"))
    }

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.plan("error"),
        barActions = listOf(NessieBarAction(NessieIconName.Plus, session.plan("new.event")) { begin(range.first) })) {
        val said = LocalClientsToast.current
        starting?.let { form ->
            CalendarEventEditor(session, form, null, { starting = null }) {
                starting = null
                said(NessieToast(session.plan("saved.added")))
                actions.refresh()
            }
        }
        connected?.let { entry ->
            NessieSheet(entry.title, true, { connected = null }) { ConnectedEvent(session, clock, entry) }
        }
        CalendarTabs(session, "mine")
        PlanDates(session, clock, range, ::change)
        OwnCalendarStep(session, self, actions)
        val asks = ahead.value?.rows("events").orEmpty().filter { awaitsAnswer(it, user, now) }
        AnswerShifts(session, clock, asks, actions)
        if (range.view == "day") OwnDayGrid(session, clock, entries, range.first, self, now, ::open)
        // A month names the days that have something; an empty week still says how free each day is.
        val days = range.days.filter { range.view != "month" || entriesOn(entries, it).isNotEmpty() }
        if (days.isEmpty()) NessieEmptyState(session.plan("list.empty"), icon = NessieIconName.Calendar)
        days.forEach { day ->
            val on = entriesOn(entries, day)
            val free = freeMinutesOn(entries, self?.optJSONObject("workingHours"), day, now)
            NessieSection(title = listOfNotNull(clock.day(day), free?.takeIf { day.plusPlanDays(1) > now }?.let {
                if (it == 0) session.plan("free.none") else session.plan("free.left", "time" to clock.duration(it))
            }).joinToString(" · ")) {
                on.forEach { entry -> PlanRow(session, clock, entry, day, people, open = ::open) }
                if (on.isEmpty()) NessieListRow(session.plan("list.free"), leading = NessieRowLeading.Icon(NessieIconName.Plus),
                    accessibilityLabel = session.plan("newOn", "day" to clock.long(day)), onClick = { begin(day) })
            }
        }
        val planned = ahead.value?.rows("events").orEmpty() + week?.rows("mine").orEmpty() +
            week?.rows("calendars").orEmpty().filter { it.optBoolean("mine") }.flatMap { it.rows("events") }
        if (tickets.value != null && ahead.value != null) {
            TicketsToPlan(session, clock, ticketsToPlan(tickets.value, planned, now), asks.isEmpty(), ::planTicket)
        }
    }
}

/** The person's day as hours: what is on it beside the hours they work. */
@Composable
private fun OwnDayGrid(
    session: PageSession, clock: PlanClock, entries: List<PlanEntry>, day: Date, self: JSONObject?, now: Date,
    open: (PlanEntry) -> Unit,
) {
    val whole = CalendarInterval(day, day.plusPlanDays(1))
    val length = (whole.end.time - whole.start.time).toDouble()
    fun at(date: Date) = (date.time - whole.start.time) / length
    fun span(interval: CalendarInterval) = NessieCalendarSpan(at(interval.start), at(interval.end))
    val working = self?.optJSONObject("workingHours")?.let { calendarWorkingHours(it, whole) } ?: listOf(whole)
    val timed = entriesOn(entries, day).filter { !it.allDay }
    if (timed.isEmpty()) return
    val ticks = listOf(0, 6, 12, 18).map { hour ->
        val mark = Calendar.getInstance().also { it.time = day; it.set(Calendar.HOUR_OF_DAY, hour) }.time
        NessieCalendarTick(at(mark), clock.time(mark))
    }
    NessieCalendarGrid(ticks, listOf(NessieCalendarLane(session.plan("you"), "", working.map(::span), timed.mapNotNull { entry ->
        CalendarInterval(entry.start, entry.end).intersect(whole)?.let { shown ->
            NessieCalendarBlock(span(shown), "${entry.title}, ${clock.hours(entry.start, entry.end)}", planTone(entry)) { open(entry) }
        }
    })), Modifier.padding(horizontal = NessieSpace.s16), now = at(now).takeIf { it in 0.0..1.0 })
}

/** The one thing that would make the reader's own days more complete, while there is one. Done in Set up. */
@Composable
private fun OwnCalendarStep(session: PageSession, self: JSONObject?, actions: PageActions) {
    if (self == null) return
    val asks = self.rows("connections").firstOrNull { it.text("state") !in setOf("connected", "unavailable") }
    val unconnected = self.text("calendar") == "not_connected"
    val providers = readPage("calendar-providers", actions.version) { session.get("/api/v1/comms/providers") }
    val offered = providers.value?.rows("providers").orEmpty().any {
        it.optBoolean("available") && it.text("provider") in setOf("google", "microsoft")
    }
    val step = when {
        asks != null -> "attention"
        unconnected && offered -> "connect"
        self.optJSONObject("workingHours") == null -> "hours"
        else -> return
    }
    NessiePageMargin {
        NessieNotice(session.plan("ownStep.$step", "account" to asks?.text("account").orEmpty()),
            tone = if (step == "attention") NessieTone.Warning else NessieTone.Info) {
            NessieButton(session.plan("ownStep.do.$step"), { session.open("/calendar?tab=setup&part=own") },
                size = NessieButtonSize.Compact)
        }
    }
}

/** Shifts somebody put the reader on, each answered here in one press. */
@Composable
private fun AnswerShifts(session: PageSession, clock: PlanClock, asks: List<JSONObject>, actions: PageActions) {
    if (asks.isEmpty()) return
    fun send(event: JSONObject, answer: String) = actions.submit("answer:${event.id}", session.plan("problem.failed")) {
        session.post("$CALENDARS/events/${segment(event.id)}/answer", JSONObject().put("answer", answer))
        actions.refresh()
    }
    NessieSection(title = session.plan("plan.answer")) {
        asks.forEach { event ->
            val span = calendarEventInterval(event) ?: return@forEach
            NessieListRow(event.text("title"),
                subtitle = listOf(clock.whole(span.start, span.end, event.optBoolean("allDay")), planPlace(event))
                    .filter(String::isNotBlank).joinToString("\n"), subtitleLines = 3,
                leading = NessieRowLeading.Icon(NessieIconName.Briefcase, NessieTone.Warning),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open(calendarEventAddress(event.id)) })
            NessiePageMargin {
                NessieButtonRow {
                    NessieButton(session.plan("answer.accept"), { send(event, "accepted") }, variant = NessieButtonVariant.Primary,
                        size = NessieButtonSize.Compact, isLoading = actions.busy == "answer:${event.id}", enabled = actions.busy == null)
                    NessieButton(session.plan("answer.decline"), { send(event, "declined") }, size = NessieButtonSize.Compact,
                        enabled = actions.busy == null)
                }
            }
        }
    }
}

/** The reader's open tickets with no time set aside. A ticket opens; its button finds the next free hour for it. */
@Composable
private fun TicketsToPlan(
    session: PageSession, clock: PlanClock, groups: Map<String, List<JSONObject>>, nothingToAnswer: Boolean,
    planTicket: (JSONObject) -> Unit,
) {
    var all by remember { mutableStateOf(false) }
    if (groups.isEmpty()) {
        if (nothingToAnswer) NessieSection(title = session.plan("plan.title")) { PageNote(session.plan("plan.nothing")) }
        return
    }
    NessieSectionHeader(session.plan("plan.title"))
    listOf("late", "due", "later").forEach { group ->
        val tickets = groups[group].orEmpty()
        if (tickets.isEmpty()) return@forEach
        val shown = if (group == "later" && !all) tickets.take(LATER_SHOWN) else tickets
        NessieSection(title = session.plan("plan.$group")) {
            shown.forEach { ticket ->
                val title = ticket.text("title").ifEmpty { session.plan("untitled") }
                val address = planTicketAddress(ticket.id, ticket.text("projectId"))
                NessieListRow(title, subtitle = calendarWireDate(ticket.text("dueDate"))?.let {
                    session.plan(if (group == "late") "plan.wasDue" else "plan.dueOn", "day" to clock.day(it))
                }, leading = NessieRowLeading.Icon(NessieIconName.Ticket, if (group == "late") NessieTone.Warning else NessieTone.Neutral),
                    accessory = address?.let { NessieRowAccessory.Chevron }, onClick = address?.let { { session.open(it) } })
                NessiePageMargin {
                    NessieButton(session.plan("plan.plan"), { planTicket(ticket) }, icon = NessieIconName.CalendarClock,
                        size = NessieButtonSize.Compact)
                }
            }
            if (shown.size < tickets.size) NessieListRow(session.planCount("plan.all", tickets.size), onClick = { all = true })
        }
    }
}

/** An event of the reader's own connected calendar, or time they are away: all it says, changed where it is kept. */
@Composable
private fun ConnectedEvent(session: PageSession, clock: PlanClock, entry: PlanEntry) {
    NessieValueRow(session.plan("field.when"), clock.whole(entry.start, entry.end, entry.allDay))
    if (entry.place.isNotBlank()) NessieValueRow(session.plan("field.place"), entry.place)
    if (entry.kind == "off") PageNote(session.plan("connected.offNote")) else {
        NessieValueRow(session.plan("field.calendar"), session.plan("connected.owner"))
        PageNote(session.plan("connected.note"))
    }
}

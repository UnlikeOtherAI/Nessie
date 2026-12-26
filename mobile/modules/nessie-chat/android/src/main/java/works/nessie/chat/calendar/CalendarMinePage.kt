package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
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
    val path = clientsQuery(TEAM_WEEK,
        mapOf("from" to wireTime(range.read.start), "to" to wireTime(range.read.end), "people" to user))
    val read = readPage(path, actions.version) { session.get(path) }
    val aheadPath = clientsQuery(LINKED, mapOf("person" to user, "when" to "ahead", "limit" to "100"))
    val ahead = readPage(aheadPath, actions.version) { session.get(aheadPath) }
    val tickets = readPage("calendar-own-tickets", actions.version) {
        session.page("/api/v1/tasks?assignee=me").rows("data")
    }
    var starting by remember { mutableStateOf<PlanForm?>(null) }
    var connected by remember(path) { mutableStateOf<PlanEntry?>(null) }
    KeepPlanFresh(session, path, read, actions, starting != null)
    FirstHours(session, read, actions)

    val week = read.value
    fun own(value: JSONObject, at: Date) =
        ownPlan(value, session.plan("untitled"), session.plan("kind.busy"), session.plan("kind.off"), at)
    val entries = remember(week, now) { week?.let { own(it, now) }.orEmpty() }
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
    val planning = rememberActions()
    /** The next free hour from now. The weeks it is looked for in are read first: the days on screen may not hold them. */
    fun planTicket(ticket: JSONObject) = planning.submit("plan:${ticket.id}", session.plan("problem.failed")) {
        val from = Date()
        val until = startOfPlanDay(from).plusPlanDays(LOOK_AHEAD_DAYS)
        val ahead = session.get(clientsQuery(TEAM_WEEK,
            mapOf("from" to wireTime(startOfPlanDay(from)), "to" to wireTime(until), "people" to user)))
        val hours = ahead.rows("people").firstOrNull { it.optBoolean("self") }?.optJSONObject("workingHours")
        val gap = nextGap(own(ahead, from), hours, from, LOOK_AHEAD_DAYS, TICKET_MINUTES)
            ?: CalendarInterval(until.atPlanHour(9), until.atPlanHour(10))
        val title = ticket.text("title").ifEmpty { session.plan("untitled") }
        starting = PlanForm("block", "mine", gap.start, gap.end, title = title, ticket = PlanTicket(ticket.id, title),
            project = ticket.text("projectId"))
    }

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.plan("error"), width = NessieScreenWidth.Full,
        barActions = listOf(NessieBarAction(NessieIconName.Plus, session.plan("new.event")) { begin(range.newDay(now)) })) {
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
        PlanDates(session, clock, range, now, change = ::change)
        // Seven lines of hours need a tablet's width. A phone has the week as a strip of its days, each opening.
        val asStrip = range.view == "week" && !wideScreen()
        if (range.isChosen || asStrip) PlanDayChoice(session, clock, range, now, entries) {
            change(mapOf("view" to if (asStrip) "day" else range.view, "day" to planDayKey(it)))
        }
        OwnCalendarStep(session, self, actions)
        val asks = ahead.value?.rows("events").orEmpty().filter { awaitsAnswer(it, user, now) }
        AnswerShifts(session, clock, asks, actions::refresh)
        if (range.view == "day" || range.view == "week" && !asStrip) OwnHours(session, clock, range, entries, self, now, ::open) {
            change(mapOf("view" to "day", "day" to planDayKey(it)))
        }
        // A list names the days that have something; an empty day still says how free it is.
        val days = if (range.view == "month") listOf(range.shown)
            else range.days.filter { range.view != "list" || entriesOn(entries, it).isNotEmpty() }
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
            TicketsToPlan(session, clock, ticketsToPlan(tickets.value, planned, now), asks.isEmpty(), planning, ::planTicket)
        }
    }
}

/**
 * The person's days as hours: what is on them beside the hours they work. A
 * week has a line for every day, and the name of one opens it.
 */
@Composable
private fun OwnHours(
    session: PageSession, clock: PlanClock, range: PlanRange, entries: List<PlanEntry>, self: JSONObject?, now: Date,
    open: (PlanEntry) -> Unit, show: (Date) -> Unit,
) {
    val isWeek = range.view == "week"
    val timed = entries.filter { !it.allDay }
    if (!isWeek && entriesOn(timed, range.first).isEmpty()) return
    val axis = PlanAxis.of(range.days, timed.map { CalendarInterval(it.start, it.end) })
    val hours = self?.optJSONObject("workingHours")
    val today = planDayKey(now)
    PlanLanes(session, clock, range.days.map { day ->
        val name = if (planDayKey(day) == today) "${session.plan("today")} · ${clock.day(day)}" else clock.day(day)
        PlanLane(if (isWeek) name else session.plan("you"), null, axis.only(day),
            hours?.let { calendarWorkingHours(it, CalendarInterval(day, day.plusPlanDays(1))) },
            entriesOn(entries, day).filter { !it.allDay || it.away }, if (isWeek) ({ show(day) }) else null)
    }, if (isWeek) null else now, open = open)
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
private fun AnswerShifts(session: PageSession, clock: PlanClock, asks: List<JSONObject>, answered: () -> Unit) {
    val actions = rememberActions()
    if (asks.isEmpty()) return
    fun send(event: JSONObject, answer: String) = actions.submit("answer:${event.id}", session.plan("problem.failed")) {
        session.post("$CALENDARS/events/${segment(event.id)}/answer", JSONObject().put("answer", answer))
        answered()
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
            if (actions.tried == "answer:${event.id}") actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        }
    }
}

/** The reader's open tickets with no time set aside. A ticket opens; its button finds the next free hour for it. */
@Composable
private fun TicketsToPlan(
    session: PageSession, clock: PlanClock, groups: Map<String, List<JSONObject>>, nothingToAnswer: Boolean, planning: PageActions,
    planTicket: (JSONObject) -> Unit,
) {
    var all by remember { mutableStateOf(false) }
    if (groups.isEmpty()) {
        if (nothingToAnswer) NessieSection(title = session.plan("plan.title")) { PageNote(session.plan("plan.nothing")) }
        return
    }
    listOf("late", "due", "later").forEach { group ->
        val tickets = groups[group].orEmpty()
        if (tickets.isEmpty()) return@forEach
        val shown = if (group == "later" && !all) tickets.take(LATER_SHOWN) else tickets
        NessieSection(title = "${session.plan("plan.title")} · ${session.plan("plan.$group")}") {
            shown.forEach { ticket ->
                val title = ticket.text("title").ifEmpty { session.plan("untitled") }
                val address = planTicketAddress(ticket.id, ticket.text("projectId"))
                NessieListRow(title, subtitle = dueDay(ticket.text("dueDate"))?.let {
                    session.plan(if (group == "late") "plan.wasDue" else "plan.dueOn", "day" to clock.day(it))
                }, leading = NessieRowLeading.Icon(NessieIconName.Ticket, if (group == "late") NessieTone.Warning else NessieTone.Neutral),
                    accessory = address?.let { NessieRowAccessory.Chevron }, onClick = address?.let { { session.open(it) } })
                NessiePageMargin {
                    NessieButton(session.plan("plan.plan"), { planTicket(ticket) }, icon = NessieIconName.CalendarClock,
                        size = NessieButtonSize.Compact, isLoading = planning.busy == "plan:${ticket.id}",
                        enabled = planning.busy == null)
                }
                if (planning.tried == "plan:${ticket.id}") planning.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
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

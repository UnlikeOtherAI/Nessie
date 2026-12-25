package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** How many weeks ahead a week can be copied onto. */
private const val WEEKS_AHEAD = 8

/**
 * Shifts: who works where, on what and when, for the whole team. One section
 * for each person, crew, project, place or vehicle, whichever the question is
 * about; what still needs people always comes first.
 */
@Composable
internal fun CalendarShiftsPage(session: PageSession) {
    val actions = rememberActions()
    val clock = remember(session.copy) { PlanClock(session) }
    val now = rememberPlanNow()
    val query = session.clientsQueryValues()
    val range = PlanRange.of(query, "day")
    val by = query["by"].takeIf { it in planRowKinds } ?: "person"
    val span = mapOf("from" to wireTime(range.first), "to" to wireTime(range.end))
    val path = clientsQuery(SCHEDULE, span)
    val read = readPage(path, actions.version) { session.get(path) }
    // People's own calendars are asked beside the plan, never before it is drawn.
    val weekPath = clientsQuery(TEAM_WEEK, span)
    val week = readPage(weekPath, actions.version) { session.get(weekPath) }
    var starting by remember { mutableStateOf<PlanForm?>(null) }
    var copying by remember { mutableStateOf(false) }
    KeepPlanFresh(session, path, read, actions, starting != null || copying)

    val schedule = read.value
    val canPlan = schedule?.optBoolean("canPlan") == true
    val events = remember(schedule) { schedule?.let(::scheduledEvents).orEmpty().filter { eventInRange(it, range.span) } }
    val people = schedule?.rows("people").orEmpty()
    val checks = remember(schedule, week.value) {
        schedule?.rows("checks").orEmpty() +
            busyChecks(events, people.map { it.text("userId") }, week.value?.rows("people").orEmpty())
    }
    fun change(values: Map<String, String?>) = session.open(clientsQuery("/calendar", query + ("tab" to "shifts") + values))
    fun begin(row: String) {
        val plan = PlanAround(schedule ?: return)
        val today = startOfPlanDay(now)
        val day = if (range.first < today && range.end > today) today else range.first
        val form = PlanForm("shift", plan.shifts, day.atPlanHour(8), day.atPlanHour(16))
        starting = when {
            row == OPEN_ROW || row == NONE_ROW -> form
            by == "person" -> form.copy(attendees = listOf(row))
            by == "crew" -> plan.withCrew(form, row)
            by == "project" -> form.copy(project = row)
            by == "place" -> form.copy(place = row)
            else -> form.copy(bookables = listOf(row))
        }
    }

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.plan("error"),
        barActions = if (!canPlan) emptyList() else listOf(
            NessieBarAction(NessieIconName.Copy, session.plan("copy.open")) { copying = true },
            NessieBarAction(NessieIconName.Plus, session.plan("new.shift")) { begin(OPEN_ROW) })) {
        val said = LocalClientsToast.current
        starting?.let { form ->
            CalendarEventEditor(session, form, null, { starting = null }) {
                starting = null
                said(NessieToast(session.plan("saved.added")))
                actions.refresh()
            }
        }
        if (copying) CopyWeek(session, clock, startOfPlanWeek(range.first), actions, { copying = false }) { first ->
            copying = false
            change(mapOf("day" to planDayKey(first)))
        }
        CalendarTabs(session, "shifts")
        PlanDates(session, clock, range, ::change)
        if (range.view != "month") NessieChipStrip {
            planRowKinds.forEach { kind ->
                NessieChip(session.plan("rows.by.$kind"), isSelected = kind == by, onClick = { change(mapOf("by" to kind)) })
            }
        }
        schedule?.let { plan ->
            val work = events.filter(::isShiftWork)
            if (canPlan) PlanBar(session, clock, draftsIn(plan, events), checks, events, people, plan.rows("bookables"), actions)
            val warnings = checks.groupBy { it.text("eventId") }.mapValues { (_, about) ->
                about.joinToString(" ") { session.checkSentence(it, clock, people, plan.rows("bookables")) { id -> events.firstOrNull { row -> row.id == id } } }
            }
            when {
                work.isEmpty() -> NessieEmptyState(session.plan("shifts.none"), icon = NessieIconName.Briefcase,
                    message = session.plan(if (canPlan) "shifts.noneHelp" else "shifts.noneYet")) {
                    if (canPlan) NessieButton(session.plan("new.shift"), { begin(OPEN_ROW) }, variant = NessieButtonVariant.Primary)
                }
                range.view == "month" -> ShiftDays(session, clock, range, work, people, warnings, now)
                else -> ShiftSections(session, clock, range, shiftRows(plan, events, by), by, people, warnings, now,
                    if (canPlan) ::begin else null)
            }
        }
    }
}

/** A month of shifts, day by day; a day with nothing on it is left out. */
@Composable
private fun ShiftDays(
    session: PageSession, clock: PlanClock, range: PlanRange, work: List<JSONObject>, people: List<JSONObject>,
    warnings: Map<String, String>, now: Date,
) {
    val entries = remember(work, now) { work.mapNotNull { planEntry(it, session.route.user, now) } }
    range.days.forEach { day ->
        val on = entriesOn(entries, day)
        if (on.isNotEmpty()) NessieSection(title = clock.long(day)) {
            on.forEach { entry -> PlanRow(session, clock, entry, day, people, warnings[entry.id]) { session.open(it.address!!) } }
        }
    }
}

@Composable
private fun ShiftSections(
    session: PageSession, clock: PlanClock, range: PlanRange, rows: List<ShiftRow>, by: String, people: List<JSONObject>,
    warnings: Map<String, String>, now: Date, begin: ((String) -> Unit)?,
) {
    val day = range.first.takeIf { range.view == "day" }
    fun openThing(row: ShiftRow) = session.open(when (by) {
        // A person opens as their whole week: shifts beside everything else they show the team.
        "person" -> clientsQuery("/calendar", mapOf("tab" to "team", "view" to "week", "day" to planDayKey(range.first), "people" to row.key))
        "crew" -> "/calendar/crews/${segment(row.key)}"
        "project" -> "/projects/${segment(row.key)}"
        "place" -> "/calendar/places/${segment(row.key)}"
        else -> "/calendar/bookables/${segment(row.key)}"
    })
    fun name(row: ShiftRow) = when {
        row.key == OPEN_ROW -> session.plan("rows.open")
        row.key == NONE_ROW -> session.plan("rows.none.$by")
        row.person != null -> session.planName(row.person)
        else -> row.name
    }
    val (busy, idle) = rows.partition { it.events.isNotEmpty() }
    busy.forEach { row ->
        val named = row.key != OPEN_ROW && row.key != NONE_ROW
        NessieSection(title = if (named) null else name(row)) {
            if (named) NessieListRow(name(row), subtitle = rowLoad(session, clock, row, range), isEmphasized = true,
                leading = rowLeading(session, by, row), accessory = NessieRowAccessory.Chevron,
                accessibilityLabel = session.plan("resource.open", "name" to name(row)), onClick = { openThing(row) })
            row.events.mapNotNull { planEntry(it, session.route.user, now) }.sortedBy { it.start }.forEach { entry ->
                PlanRow(session, clock, entry, day, people, warnings[entry.id]) { session.open(it.address!!) }
            }
        }
    }
    val quiet = idle.filter { it.key != OPEN_ROW && it.key != NONE_ROW }
    if (quiet.isNotEmpty()) NessieSection(title = session.plan("rows.nothing")) {
        quiet.forEach { row ->
            NessieListRow(name(row), subtitle = rowLoad(session, clock, row, range), leading = rowLeading(session, by, row),
                accessory = if (begin == null) NessieRowAccessory.Chevron else NessieRowAccessory.Value(session.plan("new.shift")),
                onClick = { if (begin == null) openThing(row) else begin(row.key) })
        }
    }
}

private fun rowLeading(session: PageSession, by: String, row: ShiftRow): NessieRowLeading = when (by) {
    "person" -> NessieRowLeading.Avatar(row.person?.text("displayName")?.ifBlank { null } ?: session.plan("someone"))
    "crew" -> NessieRowLeading.Icon(NessieIconName.Users)
    "project" -> NessieRowLeading.Icon(NessieIconName.Folder)
    "place" -> NessieRowLeading.Icon(NessieIconName.Pin)
    else -> NessieRowLeading.Icon(NessieIconName.Tools)
}

/** How full a row is: a person's planned hours beside the hours they work, anything else's shifts. */
private fun rowLoad(session: PageSession, clock: PlanClock, row: ShiftRow, range: PlanRange): String? {
    val person = row.person ?: return row.events.count { it.text("kind") == "shift" }.takeIf { it > 0 }
        ?.let { session.planCount("rows.shifts", it) }
    val planned = plannedMinutes(row.events, row.key, range.span)
    val hours = workingMinutes(person, range.span)
    return when {
        hours != null -> session.plan("rows.hours", "planned" to clock.duration(planned), "hours" to clock.duration(hours))
        planned > 0 -> clock.duration(planned)
        else -> null
    }
}

/** What stands between this plan and the people on it: drafts nobody has been told about, and what is worth a look first. */
@Composable
private fun PlanBar(
    session: PageSession, clock: PlanClock, drafts: List<JSONObject>, checks: List<JSONObject>, events: List<JSONObject>,
    people: List<JSONObject>, bookables: List<JSONObject>, actions: PageActions,
) {
    val said = LocalClientsToast.current
    if (drafts.isNotEmpty()) NessiePageMargin {
        NessieNotice(session.planCount("publish.waiting", drafts.size)) {
            NessieButton(session.planCount("publish.publish", drafts.size), {
                actions.submit("publish", session.plan("problem.failed")) {
                    val answer = session.post("$SCHEDULE/publish", JSONObject().put("eventIds", JSONArray(drafts.map { it.id })))
                    said(NessieToast(listOf(session.planCount("publish.done", answer.optInt("published")),
                        session.planCount("publish.told", answer.optInt("told"))).joinToString(". ")))
                    actions.refresh()
                }
            }, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact, isLoading = actions.busy == "publish",
                enabled = actions.busy == null)
        }
    }
    val listed = listedChecks(checks)
    if (listed.isNotEmpty()) {
        var open by remember { mutableStateOf(false) }
        NessieDisclosure(session.planCount("check.count", listed.size), open, { open = it }) {
            PlanChecks(session, clock, listed, events, people, bookables)
        }
    }
}

/** The warnings of a plan, a row for each, opening the shift it is about. */
@Composable
internal fun PlanChecks(
    session: PageSession, clock: PlanClock, checks: List<JSONObject>, events: List<JSONObject>, people: List<JSONObject>,
    bookables: List<JSONObject>, opens: Boolean = true,
) {
    checks.forEach { check ->
        val event = events.firstOrNull { it.id == check.text("eventId") }
        val span = event?.let(::calendarEventInterval)
        // A journey of a shift by which way it goes: both are named after the shift.
        val way = event?.text("leg").orEmpty()
        NessieListRow(session.checkSentence(check, clock, people, bookables) { id -> events.firstOrNull { it.id == id } }, titleLines = 4,
            subtitle = if (event == null || span == null) null else listOf(
                event.text("title"), if (way.isEmpty()) "" else session.plan(if (way == "back") "travel.back" else "travel.there"),
                clock.whole(span.start, span.end, event.optBoolean("allDay")),
            ).filter(String::isNotEmpty).joinToString(", "),
            leading = NessieRowLeading.Icon(NessieIconName.Warning, NessieTone.Warning),
            accessory = if (opens) NessieRowAccessory.Chevron else null,
            onClick = if (opens) ({ session.open(calendarEventAddress(check.text("eventId"))) }) else null)
    }
}

/** Copy the week on screen onto weeks ahead, as drafts: told to nobody until published. */
@Composable
private fun CopyWeek(
    session: PageSession, clock: PlanClock, monday: Date, actions: PageActions, close: () -> Unit, copied: (Date) -> Unit,
) {
    val said = LocalClientsToast.current
    val weeks = remember(monday) { (1..WEEKS_AHEAD).map { monday.plusPlanDays(7 * it) } }
    var chosen by remember(monday) { mutableStateOf(setOf(weeks.first())) }
    NessieSheet(session.plan("copy.title", "week" to clock.week(monday)), true, close, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(session.planCount("copy.copy", chosen.size), chosen.isNotEmpty() && actions.busy == null,
            actions.busy == "copy") {
            actions.submit("copy", session.plan("problem.failed")) {
                val onto = weeks.filter(chosen::contains)
                // One week after another: a week that could not be copied leaves the ones before it as they are.
                val count = onto.sumOf { week ->
                    session.post("$SCHEDULE/copy", JSONObject().put("from", wireTime(monday))
                        .put("to", wireTime(monday.plusPlanDays(7))).put("onto", wireTime(week))).optInt("copied")
                }
                said(NessieToast("${session.planCount("copy.done", count)}. ${session.plan("copy.asDrafts")}"))
                copied(onto.first())
            }
        }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        PageNote(session.plan("copy.about"))
        NessieSection(title = session.plan("copy.onto")) {
            weeks.forEach { week ->
                NessieChoiceRow(clock.week(week), week in chosen, { chosen = if (week in chosen) chosen - week else chosen + week },
                    kind = NessieChoiceKind.Multiple)
            }
        }
    }
}

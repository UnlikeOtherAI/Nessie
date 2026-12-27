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
    val span = mapOf("from" to wireTime(range.read.start), "to" to wireTime(range.read.end))
    val path = clientsQuery(SCHEDULE, span)
    val read = readPage(path, actions.version) { session.get(path) }
    // People's own calendars are asked beside the plan, never before it is drawn.
    val weekPath = clientsQuery(TEAM_WEEK, span)
    val week = readPage(weekPath, actions.version) { session.get(weekPath) }
    var starting by remember { mutableStateOf<PlanForm?>(null) }
    var copying by remember { mutableStateOf(false) }
    KeepPlanFresh(session, path, read, actions, starting != null || copying)
    FirstHours(session, week, actions)

    val schedule = read.value
    val canPlan = schedule?.optBoolean("canPlan") == true
    // The days read may be more than the days asked about: a warning can name something on one of the others.
    val around = remember(schedule) { schedule?.let(::scheduledEvents).orEmpty().filter { eventInRange(it, range.read) } }
    val events = around.filter { eventInRange(it, range.span) }
    val shown = events.map { it.id }.toSet()
    val planned = remember(around, now) { around.filter(::isShiftWork).mapNotNull { planEntry(it, session.route.user, now) } }
    // A day and a week have a row for everybody; a month and a list go day by day.
    val hasRows = range.view == "day" || range.view == "week"
    val people = schedule?.rows("people").orEmpty()
    val found = remember(schedule, week.value) {
        schedule?.rows("checks").orEmpty() +
            busyChecks(around, people.map { it.text("userId") }, week.value?.rows("people").orEmpty())
    }
    val checks = found.filter { it.text("eventId") in shown }
    fun change(values: Map<String, String?>) = session.open(clientsQuery("/calendar", query + ("tab" to "shifts") + values))
    fun begin(row: String) {
        val plan = PlanAround(schedule ?: return)
        val day = range.newDay(now)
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

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.plan("error"), width = NessieScreenWidth.Full,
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
        if (copying) CopyWeek(session, clock, startOfPlanWeek(range.shown), { copying = false }) { first ->
            copying = false
            change(mapOf("day" to planDayKey(first)))
        }
        CalendarTabs(session, "shifts")
        PlanDates(session, clock, range, now, change = ::change)
        if (range.isChosen) PlanDayChoice(session, clock, range, now, planned, ::shiftTone) {
            change(mapOf("day" to planDayKey(it)))
        }
        if (hasRows) NessieChipStrip {
            planRowKinds.forEach { kind ->
                NessieChip(session.plan("rows.by.$kind"), isSelected = kind == by, onClick = { change(mapOf("by" to kind)) })
            }
        }
        schedule?.let { plan ->
            val bookables = plan.rows("bookables")
            val named = around + plan.rows("against")
            if (canPlan) PlanBar(session, clock, draftsIn(plan, events), listedChecks(checks, shown), named, people, bookables, actions)
            // How many people are missing is on the shift's own row already.
            val warnings = checks.filter { it.text("kind") != "short" }.groupBy { it.text("eventId") }.mapValues { (_, about) ->
                about.joinToString(" ") {
                    session.checkSentence(it, clock, people, bookables) { id -> named.firstOrNull { row -> row.id == id } }
                }
            }
            when {
                events.none(::isShiftWork) -> NessieEmptyState(session.plan("shifts.none"), icon = NessieIconName.Briefcase,
                    message = session.plan(if (canPlan) "shifts.noneHelp" else "shifts.noneYet")) {
                    if (canPlan) NessieButton(session.plan("new.shift"), { begin(OPEN_ROW) }, variant = NessieButtonVariant.Primary)
                }
                hasRows -> {
                    val rows = shiftRows(plan, events, by)
                    val words = ShiftRowWords(session, clock, range, by, people)
                    ShiftRoster(rows, words, warnings, now)
                    ShiftSections(rows, words, warnings, now, if (canPlan) ::begin else null)
                }
                else -> ShiftDays(session, clock, range, planned, people, warnings,
                    if (canPlan) ({ begin(OPEN_ROW) }) else null)
            }
        }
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
    if (checks.isNotEmpty()) {
        var open by remember { mutableStateOf(false) }
        NessieDisclosure(session.planCount("check.count", checks.size), open, { open = it }) {
            PlanChecks(session, clock, checks, events, people, bookables)
        }
    }
}

/**
 * The warnings of a plan, a row for each. A row names and opens the event [opens] says: the shift it is about, on
 * that shift's own page the one it clashes with, and null in the editor, where nothing is to be left.
 */
@Composable
internal fun PlanChecks(
    session: PageSession, clock: PlanClock, checks: List<JSONObject>, events: List<JSONObject>, people: List<JSONObject>,
    bookables: List<JSONObject>, opens: String? = "eventId",
) {
    checks.forEach { check ->
        val event = opens?.let { key -> events.firstOrNull { it.id == check.text(key) } }
        val span = event?.let(::calendarEventInterval)
        NessieListRow(session.checkSentence(check, clock, people, bookables) { id -> events.firstOrNull { it.id == id } }, titleLines = 4,
            subtitle = if (event == null || span == null) null
                else session.planTitle(event) + ", " + clock.whole(span.start, span.end, event.optBoolean("allDay")),
            leading = NessieRowLeading.Icon(NessieIconName.Warning, NessieTone.Warning),
            accessory = event?.let { NessieRowAccessory.Chevron },
            onClick = event?.let { { session.open(calendarEventAddress(it.id)) } })
    }
}

/** Copy the week on screen onto weeks ahead, as drafts: told to nobody until published. */
@Composable
private fun CopyWeek(
    session: PageSession, clock: PlanClock, monday: Date, close: () -> Unit, copied: (Date) -> Unit,
) {
    val actions = rememberActions()
    val said = LocalClientsToast.current
    val weeks = remember(monday) { (1..WEEKS_AHEAD).map { monday.plusPlanDays(7 * it) } }
    var selection by remember(monday) { mutableStateOf(CalendarWeekCopy(setOf(weeks.first()))) }
    val onto = weeks.filter(selection.chosen::contains)
    NessieSheet(session.plan("copy.title", "week" to clock.week(monday)), true,
        { if (actions.busy == null) close() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(session.planCount("copy.copy", onto.size), onto.isNotEmpty() && actions.busy == null,
            actions.busy == "copy") {
            var target = onto.firstOrNull() ?: return@NessieSheetAction
            actions.submitRecovering("copy", {
                selection = selection.finish(target, null)
                session.plan("copy.unconfirmed", "week" to clock.week(target))
            }) {
                val count = onto.sumOf { week ->
                    target = week
                    session.post("$SCHEDULE/copy", JSONObject().put("from", wireTime(monday))
                        .put("to", wireTime(monday.plusPlanDays(7))).put("onto", wireTime(week))).optInt("copied")
                        .also { selection = selection.finish(week, it) }
                }
                said(NessieToast("${session.planCount("copy.done", count)}. ${session.plan("copy.asDrafts")}"))
                copied(onto.first())
            }
        }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        PageNote(session.plan("copy.about"))
        NessieSection(title = session.plan("copy.onto")) {
            weeks.forEach { week ->
                NessieChoiceRow(clock.week(week), week in selection.chosen, { selection = selection.toggle(week) },
                    kind = NessieChoiceKind.Multiple, enabled = actions.busy == null,
                    lockedReason = selection.completed[week]?.let { session.planCount("copy.done", it) })
            }
        }
    }
}

/** A lost response can mean drafts already exist. Only untouched weeks stay selected. */
internal data class CalendarWeekCopy(val chosen: Set<Date>, val completed: Map<Date, Int> = emptyMap()) {
    fun toggle(week: Date) = if (week in completed) this
        else copy(chosen = if (week in chosen) chosen - week else chosen + week)

    fun finish(week: Date, count: Int?) = copy(chosen = chosen - week,
        completed = if (count == null) completed else completed + (week to count))
}

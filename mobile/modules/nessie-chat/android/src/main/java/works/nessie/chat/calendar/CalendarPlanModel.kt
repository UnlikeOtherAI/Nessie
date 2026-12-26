package works.nessie.chat

import org.json.JSONObject
import java.util.Calendar
import java.util.Date

/**
 * A person's days and a team's shifts as values. The rules are the web's
 * (`plan-entries.ts` and `shift-rows.ts`): what is on a day, what takes time,
 * which rows the shifts have. Pure, so they are tested without a screen.
 */
internal data class PlanEntry(
    val id: String, val kind: String, val title: String, val start: Date, val end: Date, val allDay: Boolean,
    val place: String = "", val free: Boolean = false, val away: Boolean = false, val draft: Boolean = false,
    val done: Boolean = false, val unanswered: Boolean = false,
    /** The reader said they cannot: shown, and takes none of their time. */
    val declined: Boolean = false,
    /** The event itself, for one kept in Nessie. */
    val event: JSONObject? = null,
    /** The event of the reader's own connected calendar. */
    val connected: JSONObject? = null,
    /** Where it opens. */
    val address: String? = null,
)

internal fun calendarEventAddress(id: String) = "/calendar/events/${segment(id)}"

/** A ticket's own page on its board. */
internal fun planTicketAddress(id: String, project: String): String? =
    if (project.isEmpty()) null else "/projects/${segment(project)}/board?task=${segment(id)}"

internal fun planPlace(event: JSONObject): String =
    event.optJSONObject("place")?.text("name") ?: event.text("location")

private fun answerOf(event: JSONObject, user: String) = event.rows("answers").firstOrNull { it.text("userId") == user }

internal fun peopleOn(event: JSONObject): List<String> = event.cardStrings("attendees")

/** Where a named person stands with a shift: finished, started, accepted, declined, or nothing yet. */
internal fun planStanding(event: JSONObject, user: String): String? {
    val answer = answerOf(event, user) ?: return null
    return when {
        answer.text("finishedAt").isNotEmpty() -> "finished"
        answer.text("startedAt").isNotEmpty() -> "started"
        else -> answer.text("answer").ifEmpty { null }
    }
}

/** Work somebody was put on and has not answered yet, while an answer still helps. */
internal fun awaitsAnswer(event: JSONObject, user: String, now: Date): Boolean =
    event.text("kind") == "shift" && !event.optBoolean("draft") && !event.optBoolean("everyone") &&
        user in peopleOn(event) && answerOf(event, user)?.text("answer").isNullOrEmpty() &&
        calendarWireDate(event.text("end"))?.after(now) == true

/** How many more people a shift needs. Somebody who said they cannot does not count. */
internal fun openPlaces(event: JSONObject): Int {
    if (event.optBoolean("everyone") || event.isNull("headcount")) return 0
    val coming = peopleOn(event).count { answerOf(event, it)?.text("answer") != "declined" }
    return maxOf(0, event.optInt("headcount") - coming)
}

internal fun planEntry(event: JSONObject, user: String, now: Date): PlanEntry? {
    val span = calendarEventInterval(event) ?: return null
    return PlanEntry(event.id, event.text("kind").ifEmpty { "event" }, event.text("title"), span.start, span.end,
        event.optBoolean("allDay"), planPlace(event), away = event.optBoolean("away"), draft = event.optBoolean("draft"),
        done = event.optJSONObject("task")?.optBoolean("done") == true, unanswered = awaitsAnswer(event, user, now),
        event = event, address = calendarEventAddress(event.id))
}

/**
 * Everything on the reader's own days. A Nessie event comes whole; the same
 * event on the reader's row of the team's week is left out, so nothing is
 * shown twice.
 */
internal fun ownPlan(week: JSONObject, untitled: String, busy: String, away: String, now: Date): List<PlanEntry> {
    val self = week.rows("people").firstOrNull { it.optBoolean("self") } ?: return emptyList()
    val user = self.text("userId")
    val kept = (week.rows("mine") + week.rows("calendars").filter { it.optBoolean("mine") }.flatMap { it.rows("events") })
        .associateBy { it.id }
    val nessie = kept.values.mapNotNull { event ->
        val no = answerOf(event, user)?.text("answer") == "declined"
        planEntry(event, user, now)?.copy(declined = no, free = no)
    }
    val connected = self.rows("events").filter { it.id !in kept && it.text("eventId") !in kept }.mapNotNull { event ->
        val span = calendarEventInterval(event) ?: return@mapNotNull null
        val title = event.text("title").ifBlank {
            if (event.optBoolean("away")) away else if (event.isNull("title")) busy else untitled
        }
        PlanEntry("connected:${event.id}", "busy", title, span.start, span.end, event.optBoolean("allDay"),
            event.text("location"), free = event.optBoolean("free"), away = event.optBoolean("away"), connected = event)
    }
    val due = week.rows("items").filter { it.text("assigneeUserId") == user }.mapNotNull { item ->
        val day = dueDay(item.text("due")) ?: return@mapNotNull null
        PlanEntry("due:${item.id}", "due", item.text("title"), day, day.plusPlanDays(1), true,
            done = item.optBoolean("done"), address = planTicketAddress(item.id, item.text("projectId")))
    }
    val off = self.rows("timeOff").mapIndexedNotNull { index, stretch ->
        calendarEventInterval(stretch)?.let {
            PlanEntry("off:${stretch.id.ifEmpty { index.toString() }}", "off", away, it.start, it.end, true, away = true)
        }
    }
    return nessie + connected + due + off
}

internal fun onPlanDay(entry: PlanEntry, day: Date): Boolean = entry.start < day.plusPlanDays(1) && entry.end > day

private const val DAY = 24 * 60 * 60_000L

/** One day's entries: what covers the day first, then the rest as the day goes. */
internal fun entriesOn(entries: List<PlanEntry>, day: Date): List<PlanEntry> = entries.filter { onPlanDay(it, day) }
    .sortedWith(compareBy({ !(it.allDay || it.end.time - it.start.time >= DAY) }, { it.start }, { it.title }))

/** What a day of a month names: the work, with a shift's own journeys folded into it. */
internal fun plannedWork(entries: List<PlanEntry>): List<PlanEntry> {
    val on = entries.map { it.id }.toSet()
    return entries.filterNot { it.event?.text("shiftId").orEmpty() in on }
}

/** What takes the person's time. A due date does not, nor what is marked free or not yet published. */
internal fun takesTime(entry: PlanEntry): Boolean = entry.kind != "due" && !entry.free && !entry.draft &&
    !(entry.allDay && entry.kind != "off" && !entry.away)

private fun List<CalendarInterval>.without(entries: List<PlanEntry>): List<CalendarInterval> {
    var left = this
    for (entry in entries.filter(::takesTime)) left = left.flatMap { it.subtract(CalendarInterval(entry.start, entry.end)) }
    return left
}

/** Minutes of the day's working hours still free; null for somebody with no hours, or on a day they do not work. */
internal fun freeMinutesOn(entries: List<PlanEntry>, hours: JSONObject?, day: Date, now: Date): Int? {
    val working = hours?.let { calendarWorkingHours(it, CalendarInterval(day, day.plusPlanDays(1))) }.orEmpty()
    if (working.isEmpty()) return null
    val left = if (now > day) working.flatMap { it.subtract(CalendarInterval(day, maxOf(now, day))) } else working
    return (left.without(entries).sumOf { it.end.time - it.start.time } / 60_000).toInt()
}

private const val QUARTER = 15 * 60_000L

/** The first stretch of the person's working time that holds [minutes]. With no hours set, the day is nine to five. */
internal fun nextGap(entries: List<PlanEntry>, hours: JSONObject?, from: Date, days: Int, minutes: Int): CalendarInterval? {
    val first = startOfPlanDay(from)
    for (offset in 0 until days) {
        val day = first.plusPlanDays(offset)
        val weekday = Calendar.getInstance().also { it.time = day }.get(Calendar.DAY_OF_WEEK)
        val working = when {
            hours != null -> calendarWorkingHours(hours, CalendarInterval(day, day.plusPlanDays(1)))
            weekday == Calendar.SATURDAY || weekday == Calendar.SUNDAY -> emptyList()
            else -> listOf(CalendarInterval(day.atPlanHour(9), day.atPlanHour(17)))
        }
        for (gap in working.without(entries).sortedBy { it.start }) {
            val start = Date((maxOf(gap.start, from).time + QUARTER - 1) / QUARTER * QUARTER)
            val end = Date(start.time + minutes * 60_000L)
            if (end <= gap.end) return CalendarInterval(start, end)
        }
    }
    return null
}

private val closedTickets = setOf("done", "failed", "cancelled")

/** The day a ticket is due, at its local midnight: it is kept as that day's midnight in UTC. */
internal fun dueDay(due: String): Date? = calendarWireDate(due.take(10))

/** The reader's open tickets with no time set aside from now on: late, then due within the week, then the rest. */
internal fun ticketsToPlan(tickets: List<JSONObject>, planned: List<JSONObject>, now: Date): Map<String, List<JSONObject>> {
    val set = planned.filter { !it.optBoolean("draft") && calendarWireDate(it.text("end"))?.after(now) == true }
        .mapNotNull { it.optJSONObject("task")?.id }.toSet()
    val today = startOfPlanDay(now)
    val until = today.plusPlanDays(7)
    fun due(ticket: JSONObject) = dueDay(ticket.text("dueDate"))
    return tickets.filter { it.isNull("archivedAt") && it.text("status") !in closedTickets && it.id !in set }
        .sortedBy { due(it)?.time ?: Long.MAX_VALUE }
        .groupBy { ticket ->
            val day = due(ticket)
            if (day == null || day >= until) "later" else if (day < today) "late" else "due"
        }
}

// Shifts.

internal val planRowKinds = listOf("person", "crew", "project", "place", "bookable")
internal const val OPEN_ROW = "open"
internal const val NONE_ROW = "none"

/** One row of the shifts: what it is for, and its events. The open and the none row have no name of their own. */
internal data class ShiftRow(val key: String, val name: String, val events: List<JSONObject>, val person: JSONObject? = null)

/** Everything planned the reader may see in the range, once each. */
internal fun scheduledEvents(schedule: JSONObject): List<JSONObject> =
    (schedule.rows("calendars").flatMap { it.rows("events") } + schedule.rows("mine")).associateBy { it.id }.values
        .sortedBy { calendarWireDate(it.text("start")) }

internal fun isShiftWork(event: JSONObject) = event.text("kind") == "shift" || event.text("kind") == "journey"

internal fun shiftRows(schedule: JSONObject, events: List<JSONObject>, by: String): List<ShiftRow> {
    val work = events.filter(::isShiftWork)
    val open = ShiftRow(OPEN_ROW, "", work.filter { openPlaces(it) > 0 })
    if (by == "person") {
        val shown = events.filter { isShiftWork(it) || it.optBoolean("away") }
        val named = schedule.rows("people").map { person ->
            val user = person.text("userId")
            ShiftRow(user, person.text("displayName"),
                shown.filter { it.optBoolean("everyone") || user in peopleOn(it) }, person)
        }
        // Work with nobody on it is on no person's row: a journey stands beside its shift that needs people, the rest by itself.
        val needed = open.events.map { it.id }.toSet()
        val held = named.flatMap { it.events }.map { it.id }.toSet() + needed
        val (beside, nobody) = work.filter { it.id !in held }.partition { it.text("shiftId") in needed }
        val besides = beside.map { it.id }.toSet()
        return listOf(ShiftRow(OPEN_ROW, "", work.filter { it.id in needed || it.id in besides })) +
            (if (nobody.isEmpty()) emptyList() else listOf(ShiftRow(NONE_ROW, "", nobody))) + named
    }
    fun linked(event: JSONObject): List<JSONObject> = when (by) {
        "crew" -> listOfNotNull(event.optJSONObject("crew"))
        "project" -> listOfNotNull(event.optJSONObject("project"))
        "place" -> listOfNotNull(event.optJSONObject("place"))
        else -> event.rows("bookables")
    }
    val things = when (by) {
        "crew" -> schedule.rows("crews")
        "bookable" -> schedule.rows("bookables")
        // Only what something is planned for: a team keeps hundreds of places, and a row of nothing says nothing.
        else -> work.flatMap(::linked).distinctBy { it.id }.sortedBy { it.text("name").lowercase() }
    }
    val rest = work.filter { linked(it).isEmpty() }
    return listOf(open) + things.map { thing ->
        ShiftRow(thing.id, thing.text("name"), work.filter { event -> linked(event).any { it.id == thing.id } })
    } + if (rest.isEmpty()) emptyList() else listOf(ShiftRow(NONE_ROW, "", rest))
}

internal fun eventInRange(event: JSONObject, range: CalendarInterval): Boolean =
    calendarEventInterval(event)?.intersect(range) != null

/** What is still a draft in the range and is the reader's to publish. A journey is published with its shift. */
internal fun draftsIn(schedule: JSONObject, events: List<JSONObject>): List<JSONObject> {
    val changeable = schedule.rows("calendars").filter { it.optBoolean("canChange") }.map { it.id }.toSet()
    return events.filter { it.optBoolean("draft") && it.text("shiftId").isEmpty() && it.text("calendarId") in changeable }
}

/** The minutes of shifts in the range, less their breaks. Time counted twice on the clock is counted once here. */
internal fun plannedMinutes(events: List<JSONObject>, user: String, range: CalendarInterval): Int {
    val shifts = events.filter { it.text("kind") == "shift" && !it.optBoolean("allDay") &&
        answerOf(it, user)?.text("answer") != "declined" }
    var total = 0L
    var until = range.start
    for (span in shifts.mapNotNull { calendarEventInterval(it)?.intersect(range) }.sortedBy { it.start }) {
        val from = maxOf(span.start, until)
        if (span.end > from) total += span.end.time - from.time
        until = maxOf(until, span.end)
    }
    val rest = shifts.filter { calendarWireDate(it.text("start"))?.let { at -> at >= range.start && at < range.end } == true }
        .sumOf { it.optInt("breakMinutes") }
    return maxOf(0, (total / 60_000).toInt() - rest)
}

/** The hours the person works in the range, less their time off; null when they set none. */
internal fun workingTime(person: JSONObject, range: CalendarInterval): List<CalendarInterval>? {
    var left = calendarWorkingHours(person.optJSONObject("workingHours") ?: return null, range)
    for (off in person.rows("timeOff").mapNotNull(::calendarEventInterval)) left = left.flatMap { it.subtract(off) }
    return left
}

internal fun workingMinutes(person: JSONObject, range: CalendarInterval): Int? =
    workingTime(person, range)?.let { left -> (left.sumOf { it.end.time - it.start.time } / 60_000).toInt() }

/**
 * Clashes with people's own connected calendars. The schedule is answered
 * without asking one, so they are found here, from the team week this reader
 * is shown (`checksWithBusy` on the web).
 */
internal fun busyChecks(events: List<JSONObject>, everyone: List<String>, week: List<JSONObject>): List<JSONObject> {
    val kept = events.map { it.id }.toSet()
    val busy = week.associate { person ->
        person.text("userId") to person.rows("events").filter {
            it.text("eventId").isEmpty() && it.id !in kept && !it.optBoolean("free")
        }.mapNotNull(::calendarEventInterval)
    }
    val said = mutableSetOf<String>()
    // A shift before its journeys, so a journey caught in the same clash only says it again.
    return events.filter { isShiftWork(it) && !it.optBoolean("allDay") }.sortedBy { it.text("shiftId").isNotEmpty() }.flatMap { event ->
        val span = calendarEventInterval(event) ?: return@flatMap emptyList()
        val shift = event.text("shiftId").ifEmpty { event.id }
        (if (event.optBoolean("everyone")) everyone else peopleOn(event))
            .filter { user -> answerOf(event, user)?.text("answer") != "declined" }
            .filter { user -> busy[user].orEmpty().any { it.intersect(span) != null } }
            .map { user ->
                JSONObject().put("kind", "busy").put("eventId", event.id).put("userId", user)
                    .apply { if (!said.add("$user|$shift")) put("repeats", true) }
            }
    }
}

/**
 * The checks a list names: one said again, from a clash's other side or by a
 * shift's own journey, only marks its event. When only the events [shown] are
 * asked about, a clash with another one is said here first.
 */
internal fun listedChecks(checks: List<JSONObject>, shown: Set<String>? = null): List<JSONObject> = checks.filter {
    val other = it.text("otherEventId")
    !it.optBoolean("repeats") || shown != null && other.isNotEmpty() && other !in shown
}

package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** One of a person's days in the team's month: how much of it is taken, and whether they are away. */
internal data class TeamMonthDay(
    val day: Date,
    /** They work on other days, by the hours they set. */
    val off: Boolean,
    /** Away for all of the time they would work, or for some of it. */
    val away: Away?,
    /** Minutes taken, and how much of a working day that is, 0 to 1. */
    val minutes: Int, val taken: Double,
    /** Something lasts the whole day, so its minutes say nothing. */
    val allDay: Boolean,
    /** What it is, where its owner says. */
    val titles: List<String>,
) {
    enum class Away { Whole, Part }
}

/** The working day a share is measured against, for somebody who set no hours or does not work that day. */
private const val USUAL_DAY = 8 * 60

private fun List<CalendarInterval>.minutes() = (sumOf { it.end.time - it.start.time } / 60_000).toInt()
private fun List<CalendarInterval>.without(blocks: List<CalendarInterval>) =
    blocks.fold(this) { left, block -> left.flatMap { it.subtract(block) } }
private fun share(minutes: Int, worked: Int?) = minOf(1.0, minutes.toDouble() / maxOf(1, worked ?: USUAL_DAY))
private fun wholeDay(day: Date) = CalendarInterval(day, day.plusPlanDays(1))

/**
 * A month of the team, a day at a time. The rules are the web's (`month.ts`)
 * and iOS's (`CalendarTeamMonth.swift`). Pure, so they are tested without a
 * screen.
 */
internal fun teamMonthDays(person: JSONObject, days: List<Date>): List<TeamMonthDay> {
    val events = person.rows("events").mapNotNull { event -> calendarEventInterval(event)?.let { event to it } }
        .sortedBy { it.second.start }
    val away = events.filter { it.first.optBoolean("away") }.map { it.second } +
        person.rows("timeOff").mapNotNull(::calendarEventInterval)
    val busy = events.filter { !it.first.optBoolean("away") && !it.first.optBoolean("free") }.map { it.second }
    val hours = person.optJSONObject("workingHours")
    return days.map { day ->
        val whole = wholeDay(day)
        val working = hours?.let { calendarWorkingHours(it, whole) }
        val worked = working?.takeIf { it.isNotEmpty() }
        val left = listOf(whole).without(busy)
        val minutes = listOf(whole).minutes() - left.minutes()
        TeamMonthDay(day, off = working?.isEmpty() == true,
            away = when {
                away.none { it.intersect(whole) != null } -> null
                (worked ?: listOf(whole)).without(away).isEmpty() -> TeamMonthDay.Away.Whole
                else -> TeamMonthDay.Away.Part
            },
            minutes = minutes, taken = share(minutes, worked?.minutes()), allDay = left.isEmpty(),
            titles = events.filter { it.second.intersect(whole) != null }.map { it.first.text("title") }
                .filter(String::isNotBlank).distinct())
    }
}

/** How many minutes everybody is free together on each day. */
internal fun teamMonthFree(slots: List<CalendarInterval>, days: List<Date>): List<Int> =
    days.map { day -> slots.mapNotNull { it.intersect(wholeDay(day)) }.minutes() }

/**
 * What the month names on its days: who is away, and what the calendars kept
 * in Nessie hold. An absence kept on one of those is also the time off of
 * everybody it names, so it is named there and not again by the person.
 */
internal fun teamMonthEntries(
    people: List<JSONObject>, calendars: List<JSONObject>, now: Date, untitled: String, name: (JSONObject) -> String,
): List<PlanEntry> {
    val events = calendars.flatMap { it.rows("events") }
    val gone = events.filter { it.optBoolean("away") }
    val held = events.filter { it.text("shiftId").isEmpty() }.mapNotNull { planEntry(it, "", now) }
        .map { it.copy(title = it.title.ifBlank { untitled }) }
    val absent = people.flatMap { person ->
        val user = person.text("userId")
        val told = gone.filter { it.optBoolean("everyone") || user in peopleOn(it) }
        val away = (person.rows("events").filter { it.optBoolean("away") } + person.rows("timeOff")).filterNot { stretch ->
            told.any { it.text("start") == stretch.text("start") && it.text("end") == stretch.text("end") }
        }
        away.mapIndexedNotNull { index, stretch ->
            calendarEventInterval(stretch)?.let {
                PlanEntry("away:$user:$index", "off", name(person), it.start, it.end, true, away = true)
            }
        }
    }
    return absent + held
}

/**
 * A month of the team: who is away and what is planned on each day, then how
 * full everybody's days are. A day opens with its hours, and a name opens that
 * person's week.
 */
@Composable
internal fun CalendarTeamMonth(
    session: PageSession, clock: PlanClock, range: PlanRange, now: Date, people: List<JSONObject>, calendars: List<JSONObject>,
    focused: JSONObject?, slots: List<CalendarInterval>, onDay: (Date) -> Unit, onPerson: (String) -> Unit,
) {
    val named = teamMonthEntries(if (focused == null) people else emptyList(),
        focused?.let(::listOf) ?: calendars.filter { it.text("kind") != "person" }, now, session.plan("untitled"),
        session::calendarPerson)
    PlanDayChoice(session, clock, range, now, named, { if (it.away) NessieTone.Warning else NessieTone.Accent },
        isDoor = true, choose = onDay)

    val days = range.days
    val count = days.size.toDouble()
    // A day's block is as long as the day is full, from its start.
    fun span(index: Int, taken: Double) = NessieCalendarSpan(index / count, (index + maxOf(0.2, taken)) / count)
    val lanes = buildList {
        if (focused == null) {
            val checked = people.count { it.text("calendar") == "connected" }
            add(NessieCalendarLane(session.cal("freeTime.title"), session.copy.text("ClientsCalendar",
                if (checked == 0) "freeTime.nobody" else "freeTime.checked", "checked" to checked, "total" to people.size),
                listOf(NessieCalendarSpan(0.0, 1.0)),
                teamMonthFree(slots, days).withIndex().filter { it.value > 0 }.map { (index, minutes) ->
                    NessieCalendarBlock(span(index, share(minutes, null)), clock.long(days[index]) + ", " +
                        session.copy.text("ClientsCalendar", "month.free", "time" to clock.duration(minutes)), NessieTone.Success)
                }))
        }
        for (person in people.filter { focused?.includesPerson(it) != false }) {
            val plan = teamMonthDays(person, days)
            val user = person.text("userId")
            add(NessieCalendarLane(session.calendarPerson(person).ifEmpty { session.copy("Member") },
                session.calendarHiddenReason(person).orEmpty(),
                plan.withIndex().filter { !it.value.off }.map { span(it.index, 1.0) },
                plan.withIndex().filter { it.value.away != null || it.value.minutes > 0 }.map { (index, day) ->
                    val length = when (day.away) {
                        TeamMonthDay.Away.Whole -> 1.0
                        TeamMonthDay.Away.Part -> maxOf(0.5, day.taken)
                        null -> day.taken
                    }
                    NessieCalendarBlock(span(index, length), session.monthDayWords(clock, day),
                        if (day.away == null) NessieTone.Accent else NessieTone.Warning)
                }, if (user.isNotBlank()) ({ onPerson(user) }) else null))
        }
    }
    // The first day of each week is named: a phone has no room for more.
    val ticks = days.withIndex().filter { startOfPlanWeek(it.value) == it.value }
        .map { NessieCalendarTick(it.index / count, clock.date(it.value)) }
    val today = days.indexOfLast { it <= now }.takeIf { it >= 0 && now < range.end }
        ?.let { (it + (now.time - days[it].time) / 86_400_000.0) / count }
    NessieCalendarGrid(ticks, lanes, Modifier.padding(horizontal = NessieSpace.s16), now = today)
}

private fun PageSession.monthDayWords(clock: PlanClock, day: TeamMonthDay): String = buildList {
    add(clock.long(day.day))
    day.away?.let { add(cal(if (it == TeamMonthDay.Away.Whole) "away" else "month.partlyAway")) }
    if (day.allDay) add(cal("busy") + ", " + cal("allDay"))
    else if (day.minutes > 0) add(copy.text("ClientsCalendar", "month.busyFor", "time" to clock.duration(day.minutes)))
    addAll(day.titles)
}.joinToString(", ")

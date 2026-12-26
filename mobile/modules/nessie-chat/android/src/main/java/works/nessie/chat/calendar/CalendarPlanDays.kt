package works.nessie.chat

import java.util.Calendar
import java.util.Date

/** How many days a list runs for. */
private const val LIST_DAYS = 28

/**
 * The days on screen, for how much of the calendar the reader looks at. The
 * rules are the web's (`calendar-address.ts`). Pure, so they are tested
 * without a screen.
 */
internal data class PlanRange(val view: String, val shown: Date) {
    val first: Date = when (view) {
        "week" -> startOfPlanWeek(shown)
        "month" -> shown.withPlan { it.set(Calendar.DAY_OF_MONTH, 1) }
        else -> shown
    }
    val end: Date = when (view) {
        "week" -> first.plusPlanDays(7)
        "month" -> first.withPlan { it.add(Calendar.MONTH, 1) }
        "list" -> first.plusPlanDays(LIST_DAYS)
        else -> first.plusPlanDays(1)
    }
    val span get() = CalendarInterval(first, end)
    val days: List<Date> get() = daysBetween(first, end)

    /** The whole weeks one day is chosen from: its own beside a day, all the month reaches into beside a month. */
    val weeks: List<Date>
        get() = daysBetween(startOfPlanWeek(first), startOfPlanWeek(end.plusPlanDays(-1)).plusPlanDays(7))
    val isChosen get() = view == "day" || view == "month"

    /** What a page reads: every day it says something of. */
    val read: CalendarInterval
        get() = if (isChosen) weeks.let { CalendarInterval(it.first(), it.last().plusPlanDays(1)) } else span

    /** The day shown [steps] on: the next month's same day, or its last when that month is shorter. */
    fun move(steps: Int): Date = when (view) {
        "week" -> shown.plusPlanDays(7 * steps)
        "month" -> shown.withPlan { it.add(Calendar.MONTH, steps) }
        "list" -> shown.plusPlanDays(LIST_DAYS * steps)
        else -> shown.plusPlanDays(steps)
    }

    /** Whether the reader looks at today already. A list says so only when it starts today. */
    fun showsToday(now: Date) = if (view == "list") shown == startOfPlanDay(now) else now >= first && now < end

    /** The day something new starts on: the chosen one, else today while it is on screen. */
    fun newDay(now: Date): Date = when {
        isChosen -> shown
        now >= first && now < end -> startOfPlanDay(now)
        else -> first
    }

    companion object {
        val views = listOf("day", "week", "month", "list")
        fun of(query: Map<String, String?>, usual: String) =
            PlanRange(query["view"]?.takeIf { it in views } ?: usual, planDay(query["day"]))
    }
}

private fun Date.withPlan(change: (Calendar) -> Unit): Date =
    Calendar.getInstance().also { it.time = this; change(it) }.time

private fun daysBetween(first: Date, end: Date): List<Date> =
    generateSequence(first) { it.plusPlanDays(1) }.takeWhile { it < end }.toList()

/**
 * Days beside each other on one line, each drawn as the hours worth drawing:
 * what is planned with an hour around it, and never less than a working day
 * (`hoursShown` on the web).
 */
internal class PlanAxis private constructor(val days: List<Date>, val from: Int, val until: Int) {
    /** One of its days alone, as the same hours. */
    fun only(day: Date) = PlanAxis(listOf(day), from, until)

    private fun hours(day: Date) =
        CalendarInterval(day.atPlanHour(from), if (until == HOURS) day.plusPlanDays(1) else day.atPlanHour(until))

    /** Where an instant stands on the line, from 0 to 1. A time outside the hours drawn stands at their edge. */
    fun at(date: Date): Double {
        val index = days.indexOfLast { it <= date }
        if (index < 0) return 0.0
        val drawn = hours(days[index])
        val within = (date.time - drawn.start.time).toDouble() / (drawn.end.time - drawn.start.time)
        return (index + within.coerceIn(0.0, 1.0)) / days.size
    }

    /** The days something is on, each taken whole: a week as a board of days, whatever the hour. */
    fun cells(start: Date, end: Date): ClosedFloatingPointRange<Double> {
        val first = days.indexOfLast { it <= start }.coerceAtLeast(0)
        val last = days.indexOfLast { it < end }.coerceAtLeast(first)
        return first.toDouble() / days.size..(last + 1).toDouble() / days.size
    }

    fun holds(date: Date) = days.any { day -> hours(day).let { date >= it.start && date < it.end } }

    /** What there is to name along the line: the days, or for a single one its hours. */
    val marks: List<Date>
        get() {
            val day = days.singleOrNull() ?: return days
            val every = if (until - from > 15) 6 else 3
            return (from until until).filter { it % every == 0 }.map(day::atPlanHour)
        }

    companion object {
        private const val HOURS = 24

        fun of(days: List<Date>, timed: List<CalendarInterval>): PlanAxis {
            var from = 8
            var until = 17
            for (day in days) {
                val next = day.plusPlanDays(1)
                for (span in timed) {
                    if (span.start >= next || span.end <= day) continue
                    from = minOf(from, if (span.start < day) 0 else clock(span.start).first)
                    val (hour, minute) = clock(span.end)
                    until = maxOf(until, if (span.end >= next) HOURS else if (minute > 0) hour + 1 else hour)
                }
            }
            return PlanAxis(days, maxOf(0, from - 1), minOf(HOURS, until + 1))
        }

        private fun clock(date: Date) = Calendar.getInstance().let {
            it.time = date
            it.get(Calendar.HOUR_OF_DAY) to it.get(Calendar.MINUTE)
        }
    }
}

package works.nessie.chat

import org.json.JSONObject
import java.util.Calendar
import java.util.Date
import java.util.TimeZone

internal data class CalendarInterval(val start: Date, val end: Date) {
    fun intersect(other: CalendarInterval): CalendarInterval? {
        val from = maxOf(start, other.start)
        val to = minOf(end, other.end)
        return if (from < to) CalendarInterval(from, to) else null
    }

    fun subtract(other: CalendarInterval): List<CalendarInterval> {
        val overlap = intersect(other) ?: return listOf(this)
        val result = mutableListOf<CalendarInterval>()
        if (start < overlap.start) result.add(CalendarInterval(start, overlap.start))
        if (overlap.end < end) result.add(CalendarInterval(overlap.end, end))
        return result
    }
}

internal fun calendarEventInterval(value: JSONObject): CalendarInterval? {
    val start = calendarWireDate(value.text("start")) ?: return null
    val end = calendarWireDate(value.text("end")) ?: return null
    if (start >= end) return null
    return CalendarInterval(start, end).let { if (value.optBoolean("allDay")) calendarOwnDays(it) else it }
}

/**
 * Whole days are kept as their author's: from their midnight to a later one. Somebody in another zone reads them as the
 * same days of their own, so a holiday from Monday to Tuesday says so in Prague and in London.
 */
private fun calendarOwnDays(days: CalendarInterval): CalendarInterval {
    fun nearestMidnight(at: Date) = startOfPlanDay(Date(at.time + 12 * 60 * 60 * 1_000L))
    val start = nearestMidnight(days.start)
    val end = nearestMidnight(days.end)
    return if (start < end) CalendarInterval(start, end) else days
}

internal fun calendarFreeTime(
    people: List<JSONObject>, fallback: JSONObject?, window: CalendarInterval, minutes: Int, now: Date = Date(),
): List<CalendarInterval> {
    val connected = people.filter { it.text("calendar") == "connected" }
    val step = 15 * 60 * 1_000L
    val rounded = Date(((now.time + step - 1) / step) * step)
    val start = maxOf(window.start, rounded)
    if (connected.isEmpty() || start >= window.end) return emptyList()
    var slots = listOf(CalendarInterval(start, window.end))
    for (person in connected) {
        val hours = person.optJSONObject("workingHours") ?: fallback
        if (hours != null) {
            val intervals = calendarWorkingHours(hours, window)
            slots = slots.flatMap { slot -> intervals.mapNotNull(slot::intersect) }
        }
        val busy = person.rows("timeOff") + person.rows("events").filterNot { it.optBoolean("free") }
        for (block in busy.mapNotNull(::calendarEventInterval)) slots = slots.flatMap { it.subtract(block) }
    }
    return slots.filter { it.end.time - it.start.time >= minutes * 60_000L }
}

internal fun calendarWorkingHours(hours: JSONObject, window: CalendarInterval): List<CalendarInterval> {
    val zone = hours.text("timeZone")
    if (zone !in TimeZone.getAvailableIDs()) return emptyList()
    val days = listOf("sun", "mon", "tue", "wed", "thu", "fri", "sat")
    val localDay = Calendar.getInstance(TimeZone.getTimeZone(zone)).apply {
        time = window.start
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }
    val result = mutableListOf<CalendarInterval>()
    while (localDay.time < window.end) {
        val key = days[localDay.get(Calendar.DAY_OF_WEEK) - 1]
        val dayHours = hours.obj("days").obj(key)
        val start = workingHour(localDay, dayHours.text("start"))
        val end = workingHour(localDay, dayHours.text("end"))
        if (start != null && end != null && start < end) {
            window.intersect(CalendarInterval(start, end))?.let(result::add)
        }
        localDay.add(Calendar.DATE, 1)
    }
    return result
}

private fun workingHour(day: Calendar, raw: String): Date? {
    val parts = raw.split(':')
    if (parts.size != 2) return null
    val hour = parts.first().toIntOrNull()?.takeIf { it in 0..23 } ?: return null
    val minute = parts.last().toIntOrNull()?.takeIf { it in 0..59 } ?: return null
    return (day.clone() as Calendar).apply {
        set(Calendar.HOUR_OF_DAY, hour)
        set(Calendar.MINUTE, minute)
    }.time
}

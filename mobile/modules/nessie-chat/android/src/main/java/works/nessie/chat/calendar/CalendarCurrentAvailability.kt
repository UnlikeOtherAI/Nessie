package works.nessie.chat

import org.json.JSONObject
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.TimeZone

internal data class CalendarCurrentAvailability(val key: String, val until: Date? = null)

internal fun calendarCurrentAvailability(
    connected: Boolean, away: List<CalendarInterval>, busy: List<CalendarInterval>,
    working: List<CalendarInterval>?, now: Date, zone: TimeZone = TimeZone.getDefault(),
): CalendarCurrentAvailability? {
    fun covering(blocks: List<CalendarInterval>): Date? {
        var end = now
        for (block in blocks.sortedBy { it.start }) {
            if (block.start > end) break
            end = maxOf(end, block.end)
        }
        return end.takeIf { it > now }
    }

    covering(away)?.let { return CalendarCurrentAvailability("now.awayUntil", it) }
    if (!connected) return null
    covering(busy)?.let { return CalendarCurrentAvailability("now.busyUntil", it) }
    val next = busy.map { it.start }.filter { it > now }.minOrNull()
    if (working != null) {
        val shift = working.firstOrNull() ?: return CalendarCurrentAvailability("notWorking")
        if (shift.start > now) return CalendarCurrentAvailability("now.notWorkingUntil", shift.start)
        return CalendarCurrentAvailability("now.freeUntil", minOf(next ?: shift.end, shift.end))
    }
    if (next != null && calendarSameDay(now, next, zone)) return CalendarCurrentAvailability("now.freeUntil", next)
    return CalendarCurrentAvailability("now.freeToday")
}

internal fun calendarSameDay(a: Date, b: Date, zone: TimeZone): Boolean {
    val date = Calendar.getInstance(zone)
    date.time = a
    val year = date.get(Calendar.YEAR)
    val day = date.get(Calendar.DAY_OF_YEAR)
    date.time = b
    return year == date.get(Calendar.YEAR) && day == date.get(Calendar.DAY_OF_YEAR)
}

internal fun PageSession.calendarAvailabilityLabel(person: JSONObject, now: Date): String? {
    val connected = person.text("calendar") == "connected"
    val events = if (connected) person.rows("events") else emptyList()
    val timeOff = person.rows("timeOff")
    val zone = TimeZone.getDefault()
    val working = if (connected) person.optJSONObject("workingHours")?.let { hours ->
        val horizon = Calendar.getInstance(zone).apply { time = now; add(Calendar.DATE, 8) }.time
        calendarWorkingHours(hours, CalendarInterval(now, horizon))
    } else null
    val status = calendarCurrentAvailability(
        connected,
        (timeOff + events.filter { it.optBoolean("away") }).mapNotNull(::calendarEventInterval),
        (timeOff + events.filterNot { it.optBoolean("free") }).mapNotNull(::calendarEventInterval),
        working, now, zone,
    ) ?: return null
    val until = status.until ?: return cal(status.key)
    val formatter = if (calendarSameDay(now, until, zone)) DateFormat.getTimeInstance(DateFormat.SHORT, copy.locale)
    else DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, copy.locale)
    formatter.timeZone = zone
    return copy.text("ClientsCalendar", status.key, "time" to formatter.format(until))
}

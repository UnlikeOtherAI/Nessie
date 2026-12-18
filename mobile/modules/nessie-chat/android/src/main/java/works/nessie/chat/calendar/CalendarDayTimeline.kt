package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.padding
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat
import java.util.Date

private data class TimelineEntry(
    val interval: CalendarInterval,
    val label: String,
    val tone: NessieTone,
    val event: JSONObject? = null,
    val calendar: JSONObject? = null,
    val detail: String = "",
)

@Composable
internal fun CalendarDayTimeline(
    session: PageSession, day: CalendarInterval, people: List<JSONObject>, calendars: List<JSONObject>,
    focus: String?, account: String?, slots: List<CalendarInterval>, minutes: Int,
    onFree: (Date) -> Unit, onEvent: (JSONObject, JSONObject?) -> Unit,
) {
    val entries = mutableListOf<TimelineEntry>()
    val clock = DateFormat.getTimeInstance(DateFormat.SHORT, session.copy.locale)
    if (focus == null) {
        val connected = people.count { it.text("calendar") == "connected" }
        if (people.isNotEmpty()) PageNote(session.copy.text("ClientsCalendar",
            if (connected == 0) "freeTime.nobody" else "freeTime.checked",
            "checked" to connected, "total" to people.size))
        for (slot in slots) {
            val available = slot.intersect(day) ?: continue
            if (available.end.time - available.start.time >= minutes * 60_000L)
                entries.add(TimelineEntry(available, session.cal("freeTime.title"), NessieTone.Success))
        }
        for (person in people) {
            val name = person.text("label").ifBlank { person.text("name") }
            for (event in person.rows("events")) {
                if (account != null && event.text("connectionId") != account) continue
                val interval = calendarEventInterval(event)?.intersect(day) ?: continue
                entries.add(TimelineEntry(interval, event.text("title").ifBlank { session.cal("busy") },
                    if (event.optBoolean("free")) NessieTone.Neutral else NessieTone.Info, event, detail = name))
            }
            for (event in person.rows("timeOff")) {
                val interval = calendarEventInterval(event)?.intersect(day) ?: continue
                entries.add(TimelineEntry(interval, session.cal("away"), NessieTone.Warning,
                    JSONObject(event.toString()).put("title", session.cal("away")), detail = name))
            }
        }
    }
    for (calendar in calendars) {
        if (focus != null && calendar.id != focus) continue
        for (event in calendar.rows("events")) {
            val interval = calendarEventInterval(event)?.intersect(day) ?: continue
            entries.add(TimelineEntry(interval, event.text("title").ifBlank { session.cal("busy") },
                NessieTone.Accent, event, calendar, calendar.text("name")))
        }
    }
    entries.sortWith(compareBy({ it.interval.start }, { it.interval.end }))
    for ((index, entry) in entries.withIndex()) {
        val event = entry.event
        val time = if (event?.optBoolean("allDay") == true || entry.interval == day) session.cal("allDay")
            else clock.format(entry.interval.start) + " – " + clock.format(entry.interval.end)
        NessieTimelineItem(time, Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            tone = entry.tone, isLast = index == entries.lastIndex) {
            NessieListRow(entry.label, subtitle = listOf(entry.detail, event?.text("location").orEmpty())
                .filter(String::isNotBlank).joinToString(" · ").ifBlank { null },
                accessory = NessieRowAccessory.Chevron, onClick = {
                    if (event == null) onFree(entry.interval.start) else onEvent(event, entry.calendar)
                })
        }
    }
}

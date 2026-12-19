package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.padding
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat
import java.util.Date

/** The same meeting may be disclosed differently by two people's calendars. */
internal data class CalendarSelection(val collection: String, val owner: String, val id: String, val away: Boolean = false) {
    fun resolve(data: JSONObject, session: PageSession): JSONObject? {
        val calendar = data.rows(collection).singleOrNull {
            (if (collection == "people") it.text("userId") else it.id) == owner
        } ?: return null
        val row = calendar.rows(if (away) "timeOff" else "events").singleOrNull { eventKey(it) == id } ?: return null
        return if (away) JSONObject(row.toString()).put("title", session.cal("away")) else row
    }
}

private fun eventKey(event: JSONObject) = event.id.ifEmpty { event.text("start") + "/" + event.text("end") }

private data class TimelineEntry(
    val interval: CalendarInterval,
    val label: String,
    val tone: NessieTone,
    val event: JSONObject? = null,
    val calendar: JSONObject? = null,
    val detail: String = "",
    val selection: CalendarSelection? = null,
)

@Composable
internal fun CalendarDayTimeline(
    session: PageSession, day: CalendarInterval, people: List<JSONObject>, calendars: List<JSONObject>,
    focus: String?, account: String?, slots: List<CalendarInterval>, minutes: Int,
    onFree: (Date) -> Unit, onEvent: (JSONObject, JSONObject?, CalendarSelection) -> Unit,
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
            val user = person.text("userId")
            val details = buildList {
                when (person.text("calendar")) {
                    "hidden" -> add(session.cal("row.hidden"))
                    "not_connected" -> add(session.cal("row.notConnected"))
                    "unavailable" -> add(session.cal("row.unavailable"))
                    "needs_permission" -> add(session.cal("row.needsPermission"))
                    else -> Unit
                }
                person.optJSONObject("workingHours")?.let { hours ->
                    val intervals = calendarWorkingHours(hours, day)
                    if (intervals.isEmpty()) add(session.cal("notWorking"))
                    for (interval in intervals) add(clock.format(interval.start) + " – " + clock.format(interval.end))
                    val zone = hours.text("timeZone")
                    if (zone.isNotBlank() && zone != java.util.TimeZone.getDefault().id) add(zone.replace('_', ' '))
                }
            }
            if (details.isNotEmpty()) NessieListRow(name.ifEmpty { session.copy("Member") },
                subtitle = details.joinToString(" · "), subtitleLines = Int.MAX_VALUE)
            for (event in person.rows("events")) {
                if (account != null && event.text("connectionId") != account) continue
                val interval = calendarEventInterval(event)?.intersect(day) ?: continue
                entries.add(TimelineEntry(interval, session.eventTitle(event),
                    if (event.optBoolean("free")) NessieTone.Neutral else NessieTone.Info, event, detail = name,
                    selection = CalendarSelection("people", user, eventKey(event))))
            }
            for (event in person.rows("timeOff")) {
                val interval = calendarEventInterval(event)?.intersect(day) ?: continue
                entries.add(TimelineEntry(interval, session.cal("away"), NessieTone.Warning,
                    JSONObject(event.toString()).put("title", session.cal("away")), detail = name,
                    selection = CalendarSelection("people", user, eventKey(event), away = true)))
            }
        }
    }
    for (calendar in calendars) {
        if (focus != null && calendar.id != focus) continue
        for (event in calendar.rows("events")) {
            val interval = calendarEventInterval(event)?.intersect(day) ?: continue
            entries.add(TimelineEntry(interval, session.eventTitle(event),
                NessieTone.Accent, event, calendar, calendar.text("name"),
                CalendarSelection("calendars", calendar.id, eventKey(event))))
        }
    }
    entries.sortWith(compareBy({ it.interval.start }, { it.interval.end }))
    for ((index, entry) in entries.withIndex()) {
        val event = entry.event
        val time = if (event?.optBoolean("allDay") == true || entry.interval == day) session.cal("allDay")
            else clock.format(entry.interval.start) + " – " + clock.format(entry.interval.end)
        NessieTimelineItem(time, Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            tone = entry.tone, isLast = index == entries.lastIndex) {
            NessieListRow(entry.label, subtitle = listOf(entry.detail, if (event == null || event.isNull("title")) "" else event.text("location"))
                .filter(String::isNotBlank).joinToString(" · ").ifBlank { null },
                accessory = NessieRowAccessory.Chevron, onClick = {
                    if (event == null) onFree(entry.interval.start) else entry.selection?.let { onEvent(event, entry.calendar, it) }
                })
        }
    }
}

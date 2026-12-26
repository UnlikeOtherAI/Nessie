package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.padding
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat
import java.util.Calendar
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

/** Whether a person is shown beside the one calendar on screen: its events name them. */
internal fun JSONObject.includesPerson(person: JSONObject): Boolean {
    if (text("kind") == "person") return person.optBoolean("self")
    val userId = person.text("userId")
    return rows("events").any { it.optBoolean("everyone") || userId in it.cardStrings("attendees") }
}

/** Why a person's own calendar says nothing here. */
internal fun PageSession.calendarHiddenReason(person: JSONObject): String? = when (person.text("calendar")) {
    "hidden" -> cal("row.hidden")
    "not_connected" -> cal("row.notConnected")
    "unavailable" -> cal("row.unavailable")
    "needs_permission" -> cal("row.needsPermission")
    else -> null
}

private data class TimelineEntry(
    val interval: CalendarInterval,
    val label: String,
    val tone: NessieTone,
    val event: JSONObject? = null,
    val calendar: JSONObject? = null,
    val detail: String = "",
    val selection: CalendarSelection? = null,
) {
    /** Which event of a calendar kept in Nessie it is, whoever's line it stands on. */
    val kept get() = event?.text("eventId")?.ifEmpty { null } ?: event?.id?.takeIf { calendar != null }
}

@Composable
internal fun CalendarDayTimeline(
    session: PageSession, day: CalendarInterval, people: List<JSONObject>, calendars: List<JSONObject>,
    focus: String?, account: String?, slots: List<CalendarInterval>, minutes: Int, now: Date,
    onPerson: (String) -> Unit, onFree: (Date) -> Unit, onEvent: (JSONObject, JSONObject?, CalendarSelection) -> Unit,
) {
    val entries = mutableListOf<TimelineEntry>()
    val lanes = mutableListOf<NessieCalendarLane>()
    val clock = DateFormat.getTimeInstance(DateFormat.SHORT, session.copy.locale)
    val duration = (day.end.time - day.start.time).toDouble()
    if (duration <= 0) return
    fun position(date: Date) = (date.time - day.start.time) / duration
    fun span(interval: CalendarInterval) = NessieCalendarSpan(position(interval.start), position(interval.end))
    fun time(entry: TimelineEntry) =
        if (entry.event?.optBoolean("allDay") == true || entry.interval == day) session.cal("allDay")
        else clock.format(entry.interval.start) + " – " + clock.format(entry.interval.end)
    fun select(entry: TimelineEntry) {
        val event = entry.event
        if (event == null) onFree(entry.interval.start)
        else entry.selection?.let { onEvent(event, entry.calendar, it) }
    }
    // Shading means outside working hours, so a lane without hours has none.
    fun lane(label: String, start: Int, detail: String = "", working: List<CalendarInterval> = listOf(day),
        onLabel: (() -> Unit)? = null) {
        lanes.add(NessieCalendarLane(label, detail, working.map(::span), entries.drop(start).map { entry ->
            NessieCalendarBlock(span(entry.interval), listOf(label, entry.label, time(entry))
                .filter(String::isNotBlank).distinct().joinToString(" · "), entry.tone, entry.label, time(entry)) {
                select(entry)
            }
        }, onLabelClick = onLabel))
    }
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
        if (entries.isNotEmpty()) lane(session.cal("freeTime.title"), 0)
    }
    val focused = calendars.firstOrNull { it.id == focus }
    val personal = focused?.takeIf { it.text("kind") == "person" }
    // The calendar is authoritative for editable events. The availability projection
    // can omit events when a connected account is unavailable.
    val personalEvents = personal?.rows("events").orEmpty().associateBy(::eventKey)
    val visiblePeople = if (focus == null) people else people.filter { focused?.includesPerson(it) == true }
    for (person in visiblePeople) {
        val first = entries.size
        val name = session.calendarPerson(person)
        val user = person.text("userId")
        val working = person.optJSONObject("workingHours")?.let { calendarWorkingHours(it, day) }
        val details = buildList {
            if (now >= day.start && now < day.end) session.calendarAvailabilityLabel(person, now)?.let(::add)
            session.calendarHiddenReason(person)?.let(::add)
            person.optJSONObject("workingHours")?.let { hours ->
                if (working.isNullOrEmpty() && session.cal("notWorking") !in this) add(session.cal("notWorking"))
                for (interval in working.orEmpty())
                    add(clock.format(interval.start) + " – " + clock.format(interval.end))
                val zone = hours.text("timeZone")
                if (zone.isNotBlank() && zone != java.util.TimeZone.getDefault().id) add(zone.replace('_', ' '))
            }
        }
        val projected = person.rows("events")
        val events = if (personal == null) projected else
            projected.filterNot { eventKey(it) in personalEvents } + personalEvents.values
        for (event in events) {
            if (account != null && event.text("connectionId") != account) continue
            val interval = calendarEventInterval(event)?.intersect(day) ?: continue
            val personalEvent = personalEvents[eventKey(event)]
            if (personal != null && personalEvent != null) {
                entries.add(TimelineEntry(interval, session.eventTitle(personalEvent),
                    calendarEventTone(personalEvent), personalEvent, personal, name,
                    CalendarSelection("calendars", personal.id, eventKey(personalEvent))))
                continue
            }
            entries.add(TimelineEntry(interval, session.eventTitle(event),
                calendarEventTone(event), event, detail = name,
                selection = CalendarSelection("people", user, eventKey(event))))
        }
        for (event in person.rows("timeOff")) {
            val interval = calendarEventInterval(event)?.intersect(day) ?: continue
            entries.add(TimelineEntry(interval, session.cal("away"), NessieTone.Warning,
                JSONObject(event.toString()).put("title", session.cal("away")), detail = name,
                selection = CalendarSelection("people", user, eventKey(event), away = true)))
        }
        lane(name.ifEmpty { session.copy("Member") }, first, details.joinToString(" · "), working ?: listOf(day),
            if (user.isNotBlank()) ({ onPerson(user) }) else null)
    }
    for (calendar in calendars) {
        if (focus != null && calendar.id != focus) continue
        if (calendar == personal && visiblePeople.isNotEmpty()) continue
        val first = entries.size
        for (event in calendar.rows("events")) {
            val interval = calendarEventInterval(event)?.intersect(day) ?: continue
            entries.add(TimelineEntry(interval, session.eventTitle(event),
                calendarEventTone(event), event, calendar, session.calendarName(calendar),
                CalendarSelection("calendars", calendar.id, eventKey(event))))
        }
        lane(session.calendarName(calendar), first)
    }
    if (lanes.isNotEmpty()) {
        val ticks = listOf(0, 6, 12, 18).mapNotNull { hour ->
            val mark = Calendar.getInstance().apply {
                time = day.start
                set(Calendar.HOUR_OF_DAY, hour)
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }.time
            position(mark).takeIf { it in 0.0..<1.0 }?.let { NessieCalendarTick(it, clock.format(mark)) }
        }
        NessieCalendarGrid(ticks, lanes, Modifier.padding(horizontal = NessieSpace.s16), now = position(now))
    }
    // A shift has a block on the line of everybody on it and of its calendar. Under the lines it is told once.
    val told = entries.sortedWith(compareBy({ it.interval.start }, { it.interval.end })).groupBy { it.kept ?: it }.values
    for ((index, same) in told.withIndex()) {
        val entry = same.firstOrNull { it.calendar != null } ?: same.first()
        val event = entry.event
        NessieTimelineItem(time(entry), Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            tone = entry.tone, isLast = index == told.size - 1) {
            NessieListRow(entry.label, subtitle = listOf(same.map { it.detail }.distinct().joinToString(", "), if (event == null || event.isNull("title")) "" else event.text("location"))
                .filter(String::isNotBlank).joinToString(" · ").ifBlank { null },
                accessory = NessieRowAccessory.Chevron, onClick = { select(entry) })
        }
    }
}

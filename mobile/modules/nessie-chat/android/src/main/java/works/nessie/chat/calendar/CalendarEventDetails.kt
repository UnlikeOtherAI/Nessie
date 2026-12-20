package works.nessie.chat

import androidx.compose.runtime.Composable
import java.text.DateFormat
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.eventTitle(event: JSONObject) = event.text("title").ifBlank {
    when {
        event.optBoolean("away") -> cal("away")
        event.optBoolean("free") -> cal("free")
        else -> cal("busy")
    }
}

@Composable
internal fun CalendarEventDetails(
    session: PageSession, event: JSONObject, roster: List<JSONObject>, visible: List<JSONObject>,
) {
    PageNote(session.eventTitle(event))
    val allDay = event.optBoolean("allDay")
    calendarEventInterval(event)?.let { range ->
        val locale = session.copy.locale
        val format = if (allDay) DateFormat.getDateInstance(DateFormat.MEDIUM, locale)
            else DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale)
        val start = format.format(range.start)
        val end = format.format(calendarLastDay(range.end, allDay))
        PageNote(if (allDay && start == end) start else "$start · $end")
    }
    if (allDay) PageNote(session.cal("allDay"))
    if (event.optBoolean("free")) PageNote(session.cal("details.markedFree"))
    if (event.isNull("title")) {
        if (!event.optBoolean("free")) PageNote(session.cal("details.busyOnly"))
        return
    }
    if (event.optBoolean("online")) PageNote(session.cal("card.online"))
    CardText(event.text("location"))
    if (event.optBoolean("everyone")) PageNote(session.cal("nessie.event.everyoneNamed"))
    fun strings(key: String): List<String> {
        val values = event.optJSONArray(key) ?: return emptyList()
        return (0 until values.length()).map { values.opt(it) as? String ?: "" }
    }
    val named = (strings("people") + strings("attendees")).filter(String::isNotBlank).toSet()
    roster.filter { it.text("userId") in named }.forEach { PageNote(session.calendarPerson(it)) }
    val meeting = event.text("meeting")
    if (meeting.isNotBlank()) {
        val others = visible.filter { person ->
            person.rows("events").any { it.text("meeting") == meeting && it.id != event.id }
        }.joinToString(", ") { session.calendarPerson(it) }
        if (others.isNotEmpty()) PageNote(session.copy.text("ClientsCalendar", "details.alsoIn", "names" to others))
    }
    val replies = strings("guestReplies")
    strings("guests").forEachIndexed { i, guest ->
        val reply = replies.getOrNull(i)?.takeIf { it in setOf("accepted", "tentative", "declined", "pending") }
        if (guest.isNotEmpty()) NessieListRow(guest, subtitle = reply?.let { session.cal("card.reply.$it") })
    }
    val more = event.optInt("moreGuests")
    if (more > 0) PageNote("+$more")
    CardText(event.text("notes"))
}

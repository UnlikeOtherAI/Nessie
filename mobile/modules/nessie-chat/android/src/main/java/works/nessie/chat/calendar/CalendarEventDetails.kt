package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CalendarEventDetails(
    session: PageSession, event: JSONObject, roster: List<JSONObject>, visible: List<JSONObject>,
) {
    PageNote(event.text("title").ifEmpty { session.cal("busy") })
    PageNote(session.copy.date(event.text("start")) + " · " + session.copy.date(event.text("end")))
    if (event.optBoolean("allDay")) PageNote(session.cal("allDay"))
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

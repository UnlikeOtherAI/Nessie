package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat
import java.util.Calendar

@Composable
internal fun CalendarMeetingCheck(
    session: PageSession, attempt: CalendarInterval, actions: PageActions, allowResubmit: () -> Unit,
) {
    var checked by remember(attempt) { mutableStateOf(false) }
    var events by remember(attempt) { mutableStateOf<List<JSONObject>?>(null) }
    NessiePageMargin {
        NessieNotice(session.cal("schedule.unconfirmed"), tone = NessieTone.Warning)
    }
    PageButton(session.cal("schedule.checkCalendar"), actions.busy == null) {
        actions.submit("checkMeeting", session.cal("schedule.checkUnavailable")) {
            val day = Calendar.getInstance().apply {
                time = attempt.start
                set(Calendar.HOUR_OF_DAY, 0)
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }
            val from = day.time
            day.add(Calendar.DATE, 1)
            val path = clientsQuery("/api/v1/comms/calendar/team-week", mapOf(
                "from" to wireTime(from), "to" to wireTime(day.time), "people" to session.route.user,
            ))
            events = null
            checked = true
            val own = session.get(path).rows("people").singleOrNull { it.optBoolean("self") }
            if (own?.text("calendar") == "connected") {
                events = own.rows("events").filter { calendarEventInterval(it)?.intersect(attempt) != null }
            }
        }
    }
    if (checked && actions.busy == null) {
        val found = events
        val clock = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, session.copy.locale)
        PageNote(session.copy.text("ClientsCalendar", "schedule.checkTime", "time" to clock.format(attempt.start)))
        if (found == null) PageNote(session.cal("schedule.checkProvider"))
        else if (found.isEmpty()) PageNote(session.cal("schedule.noEventsAtTime"))
        else for (event in found) {
            NessieListRow(session.eventTitle(event), subtitle = calendarEventInterval(event)?.let {
                clock.format(it.start) + " – " + clock.format(it.end)
            })
        }
        PageButton(session.cal("schedule.confirmAbsent"), onClick = allowResubmit)
    }
}

package works.nessie.chat

import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.NessieTranscriptDivider

/** A separator above the message that opens a calendar day, in the viewer's time zone. */
@Composable
internal fun InboxDaySeparator(session: PageSession, message: JSONObject, previous: JSONObject?) {
    val date = parseTime(message.text("occurredAt")) ?: return
    val earlier = previous?.let { parseTime(it.text("occurredAt")) }
    if (earlier != null && inboxSameDay(date, earlier)) return
    val yesterday = Calendar.getInstance().apply { add(Calendar.DATE, -1) }.time
    // "Today", "Yesterday", or the date, with the year only when it differs, as on the web.
    val label = when {
        inboxSameDay(date, Date()) -> session.inbox("timeline.today")
        inboxSameDay(date, yesterday) -> session.inbox("timeline.yesterday")
        else -> {
            val skeleton = if (inboxYear(date) == inboxYear(Date())) "dMMM" else "dMMMy"
            SimpleDateFormat(DateFormat.getBestDateTimePattern(session.copy.locale, skeleton), session.copy.locale).format(date)
        }
    }
    NessieTranscriptDivider(label)
}

private fun inboxYear(date: Date) = Calendar.getInstance().apply { time = date }.get(Calendar.YEAR)

private fun inboxSameDay(a: Date, b: Date): Boolean {
    val first = Calendar.getInstance().apply { time = a }
    val second = Calendar.getInstance().apply { time = b }
    return first.get(Calendar.YEAR) == second.get(Calendar.YEAR) &&
        first.get(Calendar.DAY_OF_YEAR) == second.get(Calendar.DAY_OF_YEAR)
}

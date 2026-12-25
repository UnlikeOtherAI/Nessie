package works.nessie.chat

import android.icu.text.NumberFormat
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.util.Calendar
import java.util.Date

/** How long a customer may still be answered. The server enforces it; this says beforehand what it will say. */
@Composable
internal fun InboxReplyWindow(session: PageSession, stream: JSONObject) {
    val window = stream.obj("replyWindow")
    val closes = parseTime(window.text("closesAt")) ?: return
    // The line counts down without a request.
    val now by produceState(Date(), closes) {
        while (true) {
            delay(30_000)
            value = Date()
        }
    }
    val remaining = closes.time - now.time
    if (remaining <= 0) return
    val extended = if (window.optBoolean("extended")) " · " + session.inbox("window.personOnly") else ""
    if (remaining < 3_600_000) {
        val minutes = maxOf(1L, (remaining + 59_999) / 60_000).toInt()
        val form = when {
            minutes == 1 -> "one"
            session.copy.locale.language == "cs" && minutes in 2..4 -> "few"
            else -> "other"
        }
        PageNote(session.inbox("window.within_$form", "count" to minutes) + extended)
        return
    }
    val time = android.text.format.DateFormat.getBestDateTimePattern(session.copy.locale, "jm")
    fun format(pattern: String) = java.text.SimpleDateFormat(pattern, session.copy.locale).format(closes)
    fun day(date: Date) = Calendar.getInstance().apply {
        this.time = date
        set(Calendar.HOUR_OF_DAY, 12); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis
    val days = Math.round((day(closes) - day(now)) / 86_400_000.0)
    val clock = format(time)
    PageNote(when {
        days <= 0 -> session.inbox("window.byToday", "time" to clock)
        days == 1L -> session.inbox("window.byTomorrow", "time" to clock)
        days < 7 -> session.inbox("window.byWeekday", "day" to format("EEEE"), "time" to clock)
        else -> session.inbox("window.byDate", "date" to
            format(android.text.format.DateFormat.getBestDateTimePattern(session.copy.locale, "dMMMM")),
            "time" to clock)
    } + extended)
}

/** How much of the provider's limit the reply uses, shown from four fifths of it. */
@Composable
internal fun InboxReplyCounter(session: PageSession, stream: JSONObject, text: String) {
    val limit = stream.optJSONObject("replyLimit") ?: return
    val body = text.trim()
    val used = if (limit.text("unit") == "utf8_bytes") body.toByteArray().size else body.codePointCount(0, body.length)
    val most = limit.optInt("max")
    if (used < most * 0.8) return
    val number = NumberFormat.getInstance(session.copy.locale)
    PageNote(session.inbox("composer.counter", "used" to number.format(used), "max" to number.format(most)))
}

/** Meta's window has passed on every stream a reply could go to, so only a note is possible. */
@Composable
internal fun InboxWindowClosed(session: PageSession, stream: JSONObject) {
    val provider = stream.text("provider")
    val extended = if (provider !in setOf("facebook", "instagram")) false else readPage(session.route.owner, 0) {
        session.get("$CLIENTS_API/meta/status").optBoolean("humanAgentWindow")
    }.value == true
    PageNote(session.inbox(if (extended) "composer.windowClosedExtended" else "composer.windowClosed",
        "customer" to session.customerName(stream.text("customerDisplayName"), provider)))
}

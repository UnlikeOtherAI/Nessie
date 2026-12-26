package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/** What a shift would run into, and the events the checks name. */
internal class Tried(val checks: List<JSONObject> = emptyList(), val events: List<JSONObject> = emptyList())

private const val PAUSE = 500L

/**
 * What work being written down would run into, asked while there is still time
 * to change it. Nothing is saved. It asks once the person has stopped for a
 * moment; what was found before stays until there is an answer, and one that
 * fails says nothing, for the shift can be saved without it.
 */
@Composable
internal fun rememberTried(session: PageSession, asked: JSONObject?, event: JSONObject?): Tried {
    var tried by remember { mutableStateOf(Tried()) }
    LaunchedEffect(asked?.toString()) {
        if (asked == null) {
            tried = Tried()
            return@LaunchedEffect
        }
        delay(PAUSE)
        val answer = orNull { session.post("$SCHEDULE/try", asked) }
        val events = answer?.rows("events").orEmpty()
        val checks = listedChecks(answer?.rows("checks").orEmpty())
        tried = Tried(checks, events)
        // People's own calendars answer in their own time, so they are asked after the plan has.
        val busy = orNull { busyFor(session, asked, event) }.orEmpty()
        if (busy.isNotEmpty()) tried = Tried(checks + busy, events)
    }
    return tried
}

private suspend fun busyFor(session: PageSession, asked: JSONObject, event: JSONObject?): List<JSONObject> {
    val work = JSONObject(asked.toString()).put("id", asked.text("eventId").ifEmpty { "new" })
        .put("answers", event?.optJSONArray("answers") ?: JSONArray())
    val everyone = work.optBoolean("everyone")
    val people = peopleOn(work)
    val span = calendarEventInterval(work) ?: return emptyList()
    if (work.optBoolean("allDay") || !everyone && people.isEmpty()) return emptyList()
    val week = session.get(clientsQuery(TEAM_WEEK, mapOf("from" to wireTime(span.start), "to" to wireTime(span.end),
        "people" to if (everyone) null else people.joinToString(","))))
    val rows = week.rows("people")
    return busyChecks(listOf(work), rows.map { it.text("userId") }, rows)
}

private suspend fun <T> orNull(read: suspend () -> T): T? = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

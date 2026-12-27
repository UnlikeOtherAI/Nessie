package works.nessie.chat

import java.util.Calendar
import java.util.Date
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal const val CALENDAR_MEETINGS = "/api/v1/comms/calendar/meetings"

private val meetingRefusals = setOf("not_connected", "needs_permission", "needs_reauthorization", "ambiguous")

/** The organiser's own meeting access, independent of the visible week and of calendar sharing. */
internal data class MeetingAccess(val refusal: String?) {
    init {
        require(refusal == null || refusal == "no_provider" || refusal in meetingRefusals)
    }
}

internal fun meetingWasRejected(status: String, code: String?): Boolean =
    status in setOf("HTTP_401", "HTTP_403") ||
        status == "HTTP_400" && code == "VALIDATION_ERROR" ||
        status == "HTTP_409" && code in setOf("TEAM_REQUIRED", "CALENDAR_NOT_WRITABLE")

internal fun meetingReceipt(response: JSONObject): Int? {
    val count = response.opt("invited") as? Int ?: return null
    return count.takeIf {
        it >= 0 && response.id.isNotBlank() && response.text("provider") in setOf("google", "microsoft")
    }
}

internal fun calendarSelection(roster: Set<String>, selected: Set<String>, toggle: String): String? {
    val current = if (selected.isEmpty()) roster else selected.intersect(roster)
    val next = if (toggle in current) current - toggle else current + toggle
    return next.takeUnless { it.isEmpty() || it == roster }?.sorted()?.joinToString(",")
}

internal fun calendarLastDay(until: Date, allDay: Boolean) = if (allDay) Date(until.time - 1) else until

// Keep the pickers inclusive. Advance local calendar days so a clock change
// never moves an all-day event into the preceding or following day.
internal fun calendarBounds(from: Date, through: Date, allDay: Boolean, zone: TimeZone = TimeZone.getDefault()): CalendarInterval {
    fun midnight(date: Date, days: Int) = Calendar.getInstance(zone).apply {
        time = date
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
        add(Calendar.DATE, days)
    }.time
    return if (allDay) CalendarInterval(midnight(from, 0), midnight(through, 1)) else CalendarInterval(from, through)
}

internal fun guestAddresses(text: String) = text.split(Regex("""[,;\s]+""")).filter(String::isNotEmpty)
    .distinctBy(String::lowercase)

internal fun PageSession.calendarPerson(person: JSONObject) = if (person.optBoolean("self")) cal("you")
    else person.text("displayName").trim().ifBlank { cal("unknownUser") }

/** The most a meeting takes (`MEETING_MAX_GUESTS`). */
internal const val MEETING_MOST_GUESTS = 100
private const val HOST_LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
private val guestAddress = Regex("[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@$HOST_LABEL(?:\\.$HOST_LABEL)+")

internal fun guestsAreAddresses(guests: List<String>) =
    guests.size <= MEETING_MOST_GUESTS && guests.all { it.length <= 320 && guestAddress.matches(it) }

/** The people whose name holds [query], in the roster's order. */
internal fun calendarPeopleNamed(roster: List<JSONObject>, query: String, name: (JSONObject) -> String) =
    query.trim().let { term ->
        if (term.isEmpty()) roster else roster.filter { name(it).contains(term, ignoreCase = true) }
    }

internal suspend fun PageSession.calendarGuests(ids: Set<String>): Map<String, String> {
    if (ids.isEmpty()) return emptyMap()
    val result = mutableMapOf<String, String>()
    fun record(person: JSONObject, id: String) {
        val address = person.text("email").trim()
        if (id in ids && address.isNotEmpty()) result[id] = address
    }
    try {
        var cursor: String? = null
        val seen = mutableSetOf<String>()
        repeat(50) {
            val page = page(clientsQuery("/api/v1/identity/team/members", mapOf(
                "status" to "ACTIVE", "limit" to "100", "cursor" to cursor,
            )))
            page.obj("data").rows("items").forEach { record(it, it.text("userId")) }
            val meta = page.obj("meta")
            val next = meta.text("nextCursor")
            if (result.size == ids.size || !meta.optBoolean("hasMore") || next.isBlank() || !seen.add(next)) return result
            cursor = next
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: PageFailure) {
        page("/api/v1/identity/users").rows("data").forEach { record(it, it.id) }
    }
    return result
}

internal fun PageFailure.calendarRefusal() = details?.text("reason")?.takeIf {
    detail?.text("code") == "CALENDAR_NOT_WRITABLE" && it in meetingRefusals
}

package works.nessie.chat

import androidx.compose.runtime.*
import java.util.Date
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/**
 * The person's own working week. It is stored alone, as wall-clock hours in their time zone; the zone is
 * a setting of its own, so the two never drift (packages/schemas/src/working-hours.ts).
 */
internal const val WORKING_HOURS = "person.workingHours"
internal const val TIME_ZONE = "clock.timeZone"
private const val SETTINGS = "/api/v1/workflows/settings/scoped"
internal val weekdays = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")
private val usualDays = weekdays.take(5).associateWith { "09:00" to "17:00" }

internal fun calendarSettingsPath(vararg keys: String) =
    clientsQuery(SETTINGS, mapOf("scope" to "user", "keys" to keys.joinToString(",")))

internal fun calendarSetting(reply: JSONObject, key: String): Any? =
    reply.rows("settings").firstOrNull { it.text("key") == key }?.opt("value")?.takeUnless { it == JSONObject.NULL }

/** UTC is what the server keeps for somebody with no zone at any level. */
internal fun calendarZone(reply: JSONObject): String =
    (calendarSetting(reply, TIME_ZONE) as? JSONObject)?.text("timeZone")
        ?.takeIf { it in TimeZone.getAvailableIDs() } ?: "UTC"

/** The stored week in the person's zone, as the team's week draws everybody else's. */
internal fun ownWorkingHours(reply: JSONObject): JSONObject? {
    val days = (calendarSetting(reply, WORKING_HOURS) as? JSONObject)?.optJSONObject("days") ?: return null
    return JSONObject().put("timeZone", calendarZone(reply)).put("days", days)
}

internal fun workingWeek(days: Map<String, Pair<String, String>>): JSONObject {
    val payload = JSONObject()
    weekdays.forEach { day ->
        val hours = days[day]
        payload.put(day, if (hours == null) JSONObject.NULL
            else JSONObject().put("start", hours.first).put("end", hours.second))
    }
    return JSONObject().put("days", payload)
}

internal fun timeOffEndingAfter(entries: List<JSONObject>, moment: Date) =
    entries.filter { entry -> calendarWireDate(entry.text("end"))?.after(moment) == true }

internal suspend fun PageSession.saveCalendarSetting(key: String, value: Any) {
    exchange("$SETTINGS/$key", "PUT", JSONObject().put("scope", "user").put("value", value).put("locked", false))
}

/**
 * A person who never set any hours gets the usual week on their first visit. True once this visit
 * stored it, so the page can say so. A refusal is not repeated until the page opens again.
 */
@Composable
internal fun rememberFirstHours(session: PageSession, settings: Read<JSONObject>, actions: PageActions): Boolean {
    var started by remember { mutableStateOf(false) }
    var given by remember { mutableStateOf(false) }
    val reply = settings.value.takeUnless { settings.loading || settings.failed }
    val missing = reply != null && calendarSetting(reply, WORKING_HOURS) == null
    LaunchedEffect(missing) {
        if (!missing || started) return@LaunchedEffect
        started = true
        try {
            session.saveCalendarSetting(WORKING_HOURS, workingWeek(usualDays))
            given = true
            actions.refresh()
        } catch (cancelled: CancellationException) {
            started = false
            throw cancelled
        } catch (_: Exception) {
            // Nobody asked for this; the hours can still be saved by hand.
        }
    }
    return given
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/**
 * When the calendar was last checked, and what it covers. A family acts on what this screen says,
 * so it never looks more complete than it is: with nothing connected it says "the family calendar
 * only", and when a check failed or somebody's calendar cannot be read it says so, with the last
 * good time and a way to check again. `failed` is a check that did not get through: the days
 * shown are the ones before it.
 */
@Composable
internal fun FamilyWeekFreshness(
    session: PageSession, week: JSONObject, checkedAt: Date, failed: Boolean, checking: Boolean, retry: () -> Unit,
) {
    fun calendars(people: List<JSONObject>) = session.famList(people.map { person ->
        if (person.optBoolean("self")) session.fam("calendar.freshness.yours")
        else session.fam("calendar.freshness.theirs", "name" to FamilyWeek.firstName(person.text("displayName")))
    })
    val time = FamilyDay.time(checkedAt, session.copy.locale)
    val checked = session.fam("calendar.freshness.checked", "time" to time)
    val (connected, failing) = FamilyWeek.coverage(week)
    if (failed || failing.isNotEmpty()) {
        val message = if (failed) session.fam("calendar.freshness.failed", "time" to time)
            else session.fam("calendar.freshness.failing", "names" to calendars(failing)) + " " + checked
        NessiePageMargin {
            NessieNotice(message, tone = NessieTone.Warning) {
                NessieButton(
                    session.fam("calendar.freshness.retry"), onClick = retry, icon = NessieIconName.Refresh,
                    variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact, isLoading = checking,
                )
            }
        }
        return
    }
    val covers = if (connected.isEmpty()) session.fam("calendar.freshness.familyOnly")
        else session.fam("calendar.freshness.covers", "names" to calendars(connected))
    NessiePageMargin {
        NessieText("$checked $covers", role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
    }
}

/**
 * The reader's own calendar, behind one row: how it stands, and the way to connect one and choose
 * what the family sees of it. The row says so when an account needs its owner. Absent where it
 * would offer nothing: no calendar of theirs and none to connect here.
 */
@Composable
internal fun FamilyCalendarSettingsRow(
    session: PageSession, week: JSONObject, offersCalendar: Boolean, changed: () -> Unit,
) {
    var settings by remember { mutableStateOf(false) }
    val connections = week.rows("people").firstOrNull { it.optBoolean("self") }?.rows("connections").orEmpty()
    if (connections.isEmpty() && !offersCalendar) return
    val waiting = connections.firstOrNull { it.text("state") != "connected" }
    val line = when {
        waiting != null -> session.fam(
            when (waiting.text("state")) {
                "needs_permission" -> "calendar.yours.needsPermission"
                "needs_reauthorization" -> "calendar.yours.needsReconnect"
                else -> "calendar.yours.unavailable"
            },
            "account" to waiting.text("account"),
        )
        connections.isNotEmpty() -> session.fam("calendar.yours.connected", "account" to connections[0].text("account"))
        else -> session.fam("calendar.yours.notConnected")
    }
    // An account that cannot be read mends itself; one that waits for its owner says so.
    val needsOwner = connections.any { it.text("state") !in setOf("connected", "unavailable") }
    NessieSection {
        NessieListRow(
            session.fam(if (needsOwner) "calendar.settings.attention" else "calendar.settings.open"),
            subtitle = line,
            leading = NessieRowLeading.Icon(
                if (needsOwner) NessieIconName.Warning else NessieIconName.Settings,
                if (needsOwner) NessieTone.Warning else NessieTone.Neutral,
            ),
            accessory = NessieRowAccessory.Chevron, subtitleLines = 3, onClick = { settings = true },
        )
    }
    FamilyCalendarSettingsSheet(session, settings, connections, changed) { settings = false }
}

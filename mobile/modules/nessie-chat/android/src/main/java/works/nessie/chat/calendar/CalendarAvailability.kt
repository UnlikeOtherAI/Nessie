package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormatSymbols
import java.util.Calendar
import java.util.Date
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import works.nessie.ui.*

private const val OFF = "person.timeOff"
private const val VISIBILITY = "calendar.teamVisibility"
private val clockPattern = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")

@Composable
internal fun CalendarAvailability(session: PageSession, actions: PageActions, hoursSetForYou: Boolean) {
    fun t(key: String) = session.copy.text("ClientsCalendar", key)
    val path = calendarSettingsPath(WORKING_HOURS, TIME_ZONE, OFF, VISIBILITY)
    val failures = remember(session) { CalendarSaveFailures() }
    val settings = readPage(path, actions.version) { session.get(path) }
    if (settings.failed) {
        NessieErrorState(t("saveFailed"), onRetry = actions::refresh)
        return
    }
    val reply = settings.value ?: return
    fun setting(key: String) = calendarSetting(reply, key)
    fun save(key: String, value: Any) {
        actions.submit(key, t("saveFailed")) {
            try {
                session.saveCalendarSetting(key, value)
                failures.record(key, saved = true)
                actions.refresh()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failures.record(key, saved = false)
            }
        }
    }
    @Composable
    fun warning(key: String, title: String) {
        if (key in failures) {
            NessieErrorState(t(title) + " — " + t("saveFailed"), layout = NessieStateLayout.Inline)
        }
    }
    val visibility = setting(VISIBILITY) as? String ?: "busy"
    NessieSection(title = t("calendarSharing.title")) {
        listOf("guests", "everything", "busy", "nothing").forEach { option ->
            NessieListRow(t("calendarSharing.$option"), isSelected = option == visibility, onClick = {
                if (actions.busy == null && option != visibility) save(VISIBILITY, option)
            })
        }
        PageNote(t("calendarSharing.${visibility}Help"))
        warning(VISIBILITY, "calendarSharing.title")
    }
    if (hoursSetForYou) PageNote(t("hours.setForYou"))
    var showHours by remember { mutableStateOf(false) }
    PageButton(t("hours.title")) { showHours = !showHours }
    if (showHours) {
        val stored = setting(WORKING_HOURS) as? JSONObject
        val days = stored?.obj("days") ?: JSONObject()
        val zone = calendarZone(reply)
        // Keyed by the words, so choosing a zone does not drop a change of the times.
        val edits = remember(stored?.toString()) {
            mutableStateMapOf<String, Pair<String, String>>().apply {
                weekdays.forEachIndexed { index, key ->
                    if (days.optJSONObject(key) != null) {
                        put(key, days.obj(key).text("start") to days.obj(key).text("end"))
                    } else if (stored == null && index < 5) put(key, "09:00" to "17:00")
                }
            }
        }
        val clock = remember { SimpleDateFormat("HH:mm", Locale.ROOT).apply { isLenient = false } }
        val labels = DateFormatSymbols.getInstance(session.copy.locale).weekdays
        weekdays.forEachIndexed { index, day ->
            val hours = edits[day]
            NessieListRow(labels[(index + 1) % 7 + 1], isSelected = hours != null, onClick = {
                if (hours == null) edits[day] = "09:00" to "17:00" else edits.remove(day)
            })
            if (hours != null) {
                fun time(value: String) = clock.parse(value.takeIf { clockPattern.matches(it) } ?: "00:00")!!
                LocalDateTimeRow(session.copy, t("timeOff.from"), time(hours.first), {
                    edits[day] = clock.format(it) to hours.second
                }, mode = NessieDateMode.Time)
                LocalDateTimeRow(session.copy, t("timeOff.until"), time(hours.second), {
                    edits[day] = hours.first to clock.format(it)
                }, mode = NessieDateMode.Time)
                if (hours.first >= hours.second || !clockPattern.matches(hours.first) || !clockPattern.matches(hours.second)) {
                    NessieErrorState(t("hours.invalid"), layout = NessieStateLayout.Inline)
                }
            }
        }
        val zones = remember { TimeZone.getAvailableIDs().filter { '/' in it || it == "UTC" }.sorted() }
        var choosingZone by remember { mutableStateOf(false) }
        NessieListRow(t("hours.zone"), subtitle = zone, accessory = NessieRowAccessory.Chevron,
            onClick = { choosingZone = true })
        if (choosingZone) NessieSelectSheet(t("hours.zone"), true, { choosingZone = false },
            zones.map { NessieOption(it, it) }, t("hours.zone"), zone, {
                choosingZone = false
                // The person's time zone is held once: choosing one here chooses it everywhere.
                if (it != zone) save(TIME_ZONE, JSONObject().put("timeZone", it))
            })
        if (edits.isEmpty()) PageNote(t("hours.invalid"))
        val valid = edits.isNotEmpty() && edits.values.all {
            clockPattern.matches(it.first) && clockPattern.matches(it.second) && it.first < it.second
        }
        PageButton(t("nessie.save"), valid && actions.busy == null) {
            save(WORKING_HOURS, workingWeek(edits))
        }
    }
    warning(WORKING_HOURS, "hours.title")
    warning(TIME_ZONE, "hours.zone")
    var showOff by remember { mutableStateOf(false) }
    PageButton(t("timeOff.title")) { showOff = !showOff }
    if (showOff) {
        val stored = setting(OFF) as? JSONObject
        val now = Date()
        // What has ended is no longer the team's concern; the last week of it is kept when the list is saved.
        val kept = timeOffEndingAfter(stored?.rows("entries").orEmpty(), Date(now.time - 7 * 86_400_000L))
        val ahead = timeOffEndingAfter(kept, now)
        var from by remember { mutableStateOf(Calendar.getInstance().apply { add(Calendar.DATE, 1) }.time) }
        var to by remember { mutableStateOf(Calendar.getInstance().apply { add(Calendar.DATE, 2) }.time) }

        fun saveEntries(next: List<JSONObject>) =
            save(OFF, if (next.isEmpty()) JSONObject.NULL else JSONObject().put("entries", JSONArray(next)))

        val clock = remember(session.copy) { PlanClock(session) }
        ahead.forEach { row ->
            calendarEventInterval(row)?.let { PageNote(clock.away(it.start, it.end)) }
            PageButton(t("timeOff.remove"), actions.busy == null) { saveEntries(kept.filter { it.id != row.id }) }
        }
        LocalDateTimeRow(session.copy, t("timeOff.from"), from, { from = it },
            mode = NessieDateMode.DateTime)
        LocalDateTimeRow(session.copy, t("timeOff.until"), to, { to = it },
            mode = NessieDateMode.DateTime)
        val valid = to.time - from.time in 1L..31_622_400_000L
        if (!valid) PageNote(t("timeOff.invalid"))
        PageButton(t("timeOff.add"), valid && kept.size < 50 && actions.busy == null) {
            val next = kept + JSONObject().put("id", UUID.randomUUID().toString())
                .put("start", wireTime(from)).put("end", wireTime(to))
            saveEntries(next.sortedBy { it.text("start") })
        }
    }
    warning(OFF, "timeOff.title")
}

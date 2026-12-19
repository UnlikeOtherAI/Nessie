package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormatSymbols
import java.util.Calendar
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import works.nessie.ui.*

private const val SETTINGS = "/api/v1/workflows/settings/scoped"
private const val HOURS = "person.workingHours"
private const val OFF = "person.timeOff"
private const val VISIBILITY = "calendar.teamVisibility"
private val weekdays = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")
private val clockPattern = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")

@Composable
internal fun CalendarAvailability(session: PageSession, actions: PageActions) {
    fun t(key: String) = session.copy.text("ClientsCalendar", key)
    val path = clientsQuery(SETTINGS, mapOf("scope" to "user", "keys" to "$HOURS,$OFF,$VISIBILITY"))
    val settings = readPage(path, actions.version) { session.get(path) }
    if (settings.failed) {
        NessieErrorState(t("saveFailed"), onRetry = actions::refresh)
        return
    }
    val rows = settings.value?.rows("settings") ?: return
    fun setting(key: String) = rows.firstOrNull { it.text("key") == key }?.opt("value")
    fun save(key: String, value: Any) {
        actions.submit(key, t("saveFailed")) {
            session.exchange("$SETTINGS/$key", "PUT", JSONObject().put("scope", "user")
                .put("value", value).put("locked", false))
            actions.refresh()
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
    }
    var showHours by remember { mutableStateOf(false) }
    PageButton(t("hours.title")) { showHours = !showHours }
    if (showHours) {
        val stored = setting(HOURS) as? JSONObject
        val days = stored?.obj("days") ?: JSONObject()
        var zone by remember(stored) { mutableStateOf(stored?.text("timeZone").orEmpty().ifEmpty { TimeZone.getDefault().id }) }
        val edits = remember(stored) {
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
                NessieDateField(t("timeOff.from"), time(hours.first), {
                    edits[day] = clock.format(it) to hours.second
                }, mode = NessieDateMode.Time, locale = session.copy.locale)
                NessieDateField(t("timeOff.until"), time(hours.second), {
                    edits[day] = hours.first to clock.format(it)
                }, mode = NessieDateMode.Time, locale = session.copy.locale)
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
            zones.map { NessieOption(it, it) }, t("hours.zone"), zone, { zone = it; choosingZone = false })
        if (edits.isEmpty() || zone !in TimeZone.getAvailableIDs()) PageNote(t("hours.invalid"))
        val valid = zone in TimeZone.getAvailableIDs() && edits.isNotEmpty() && edits.values.all {
            clockPattern.matches(it.first) && clockPattern.matches(it.second) && it.first < it.second
        }
        PageButton(t("nessie.save"), valid && actions.busy == null) {
            val payload = JSONObject()
            weekdays.forEach { day ->
                val hours = edits[day]
                payload.put(day, if (hours == null) JSONObject.NULL
                    else JSONObject().put("start", hours.first).put("end", hours.second))
            }
            save(HOURS, JSONObject().put("timeZone", zone).put("days", payload))
        }
    }
    var showOff by remember { mutableStateOf(false) }
    PageButton(t("timeOff.title")) { showOff = !showOff }
    if (showOff) {
        val stored = setting(OFF) as? JSONObject
        val entries = stored?.rows("entries").orEmpty()
        var from by remember { mutableStateOf(Calendar.getInstance().apply { add(Calendar.DATE, 1) }.time) }
        var to by remember { mutableStateOf(Calendar.getInstance().apply { add(Calendar.DATE, 2) }.time) }

        fun saveEntries(next: List<JSONObject>) =
            save(OFF, if (next.isEmpty()) JSONObject.NULL else JSONObject().put("entries", JSONArray(next)))

        entries.forEach { row ->
            PageNote(session.copy.date(row.text("start")) + " · " + session.copy.date(row.text("end")))
            PageButton(t("timeOff.remove"), actions.busy == null) { saveEntries(entries.filter { it.id != row.id }) }
        }
        NessieDateField(t("timeOff.from"), from, { from = it },
            mode = NessieDateMode.DateTime, locale = session.copy.locale)
        NessieDateField(t("timeOff.until"), to, { to = it },
            mode = NessieDateMode.DateTime, locale = session.copy.locale)
        val valid = to.time - from.time in 1L..31_622_400_000L
        PageButton(t("timeOff.add"), valid && entries.size < 50 && actions.busy == null) {
            val next = entries + JSONObject().put("id", UUID.randomUUID().toString())
                .put("start", wireTime(from)).put("end", wireTime(to))
            saveEntries(next.sortedBy { it.text("start") })
        }
    }
}

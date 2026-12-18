package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import works.nessie.ui.*

private val week = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")
private fun day(state: String = "unknown") = JSONObject().put("state", state)
    .put("intervals", JSONArray().also { if (state == "intervals") it.put(workday()) })
private fun workday() = JSONObject().put("start", 540).put("end", 1020).put("endDayOffset", 0)
private fun PageSession.hours(name: String) = records("profiles.hours.$name")
private fun initialHours() = JSONObject().put("timeZone", TimeZone.getDefault().id)
    .put("weekly", JSONObject(week.associateWith { day() })).put("exceptions", JSONArray())

@Composable
internal fun RecordHours(session: PageSession, label: String, value: JSONObject?, change: (Any?) -> Unit) {
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    PageButton(label) { editing = value?.let { JSONObject(it.toString()) } ?: initialHours() }
    val draft = editing ?: return
    fun modify(update: (JSONObject) -> Unit) { editing = JSONObject(draft.toString()).also(update) }
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false } }
    val zones = remember { TimeZone.getAvailableIDs().sorted().map { NessieOption(it, it) } }
    NessieSheet(label, true, { editing = null }) {
        NessieSelect(session.hours("timeZone"), draft.text("timeZone"), { zone ->
            modify { it.put("timeZone", zone) }
        }, zones)
        week.forEach { name ->
            var expanded by remember(name) { mutableStateOf(false) }
            val model = draft.obj("weekly").obj(name)
            NessieDisclosure(session.hours("days.$name"), expanded, { expanded = it },
                detail = session.hours(model.text("state").ifEmpty { "unknown" })) {
                HoursDay(session, model) { next ->
                    modify { it.put("weekly", it.obj("weekly").put(name, next)) }
                }
            }
        }
        val exceptions = draft.rows("exceptions")
        exceptions.forEachIndexed { index, exception ->
            val date = runCatching { format.parse(exception.text("date")) }.getOrNull() ?: Date()
            fun changeException(key: String, next: Any) {
                modify { it.getJSONArray("exceptions").getJSONObject(index).put(key, next) }
            }
            NessieDateField(session.hours("exceptionDate"), date, { changeException("date", format.format(it)) },
                locale = session.copy.locale)
            HoursDay(session, exception.obj("hours")) { changeException("hours", it) }
            PageButton(session.hours("removeException")) { modify { it.getJSONArray("exceptions").remove(index) } }
        }
        PageButton(session.hours("addException"), exceptions.size < 366) {
            modify {
                val exception = JSONObject().put("hours", day()).put("date", format.format(Date()))
                it.put("exceptions", (it.optJSONArray("exceptions") ?: JSONArray()).put(exception))
            }
        }
        val valid = exceptions.distinctBy { it.text("date") }.size == exceptions.size &&
            (week.map { draft.obj("weekly").obj(it) } + exceptions.map { it.obj("hours") }).all { entry ->
                entry.text("state") != "intervals" || entry.rows("intervals").let { rows ->
                    rows.isNotEmpty() && rows.all { it.optInt("start") < it.optInt("end") + it.optInt("endDayOffset") * 1440 }
                }
            }
        if (!valid) PageNote(session.records("fields.invalidValue"))
        PageButton(session.records("fields.save"), valid) { change(draft); editing = null }
        if (value != null) PageButton(session.records("profiles.clear")) { change(null); editing = null }
    }
}

@Composable
private fun HoursDay(session: PageSession, value: JSONObject, update: (JSONObject) -> Unit) {
    val rows = value.rows("intervals")
    NessieSelect(session.hours("intervals"), value.text("state"), { update(day(it)) },
        listOf("unknown", "closed", "all_day", "intervals").map { NessieOption(it, session.hours(it)) })
    if (value.text("state") != "intervals") return
    fun replace(array: JSONArray) = update(JSONObject().put("state", "intervals").put("intervals", array))
    rows.forEachIndexed { index, row ->
        fun set(key: String, n: Int) { replace(JSONArray(rows).put(index, JSONObject(row.toString()).put(key, n))) }
        for (key in listOf("start", "end")) {
            val minutes = row.optInt(key) % 1440
            val time = Calendar.getInstance().apply { set(2001, 0, 1, minutes / 60, minutes % 60, 0) }.time
            NessieDateField(session.hours(key), time, { next ->
                val calendar = Calendar.getInstance().apply { this.time = next }
                set(key, calendar.get(Calendar.HOUR_OF_DAY) * 60 + calendar.get(Calendar.MINUTE))
            }, mode = NessieDateMode.Time, locale = session.copy.locale, hourLabel = session.copy("hour"),
                minuteLabel = session.copy("minute"))
        }
        NessieSelect(session.hours("endDay"), row.optInt("endDayOffset"), { set("endDayOffset", it) },
            listOf(NessieOption(0, session.hours("sameDay")), NessieOption(1, session.hours("nextDay"))))
        PageButton(session.records("fields.remove")) { replace(JSONArray(rows).apply { remove(index) }) }
    }
    PageButton(session.hours("addInterval"), rows.size < 8) { replace(JSONArray(rows).put(workday())) }
}

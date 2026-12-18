package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

private const val CALENDARS = "/api/v1/comms/calendars"
private fun PageSession.cal(key: String) = copy.text("ClientsCalendar", key)
private fun dayFormat() = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false }

internal fun calendarWireDate(raw: String): Date? =
    if (raw.length == 10) runCatching { dayFormat().parse(raw) }.getOrNull() else parseTime(raw)

private fun calendarDay(raw: String?): Calendar = Calendar.getInstance().apply {
    raw?.let { runCatching { dayFormat().parse(it) }.getOrNull() }?.let { time = it }
    set(Calendar.HOUR_OF_DAY, 0)
    set(Calendar.MINUTE, 0)
    set(Calendar.SECOND, 0)
    set(Calendar.MILLISECOND, 0)
}

private fun Calendar.shiftDays(days: Int): Calendar = (clone() as Calendar).apply { add(Calendar.DATE, days) }

private data class AndroidCalendarDraft(
    val calendar: JSONObject?, val date: Date, val event: JSONObject? = null, val start: Date? = null,
)

@Composable
internal fun CalendarPage(session: PageSession) {
    val actions = rememberActions()
    val query = session.clientsQueryValues()
    val day = calendarDay(query["day"])
    val week = query["view"] == "week"
    val monday = day.shiftDays(-((day.get(Calendar.DAY_OF_WEEK) + 5) % 7))
    val first = if (week) monday else day
    val count = if (week) 7 else 1
    val path = clientsQuery("/api/v1/comms/calendar/team-week", mapOf(
        "from" to wireTime(first.time), "to" to wireTime(first.shiftDays(count).time), "people" to query["people"],
    ))
    val read = readPage(path, actions.version) { session.get(path) }
    val directory = readPage(CALENDARS, actions.version) { session.get(CALENDARS) }
    val hoursPath = "/api/v1/workflows/settings/scoped?scope=user&keys=person.workingHours"
    val hours = readPage(hoursPath, actions.version) {
        session.get(hoursPath).rows("settings").firstOrNull()?.optJSONObject("value") ?: JSONObject()
    }
    val minutes = query["length"]?.toIntOrNull()?.takeIf { it in setOf(30, 60, 120) } ?: 60
    val people = read.value?.rows("people").orEmpty()
    val slots = calendarFreeTime(people, hours.value?.takeUnless { it.length() == 0 },
        CalendarInterval(first.time, first.shiftDays(count).time), minutes)
    var draft by remember(session.route.address) {
        mutableStateOf<AndroidCalendarDraft?>(if (query["schedule"] == "1") AndroidCalendarDraft(null, day.time) else null)
    }
    var detail by remember(session.route.address) { mutableStateOf<JSONObject?>(null) }

    fun change(vararg changes: Pair<String, String?>) = session.open(clientsQuery("/calendar", query + changes))

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.cal("tryAgain")) {
        val edit = draft
        val event = detail
        when {
            edit != null -> CalendarEditor(
                session, edit, query["guest"].orEmpty(), read.value?.rows("roster").orEmpty(), minutes, actions,
            ) {
                draft = null
                if (query["schedule"] == "1") change("schedule" to null, "guest" to null)
            }
            event != null -> {
                PageNote(event.text("title"))
                PageNote(session.copy.date(event.text("start")) + " · " + session.copy.date(event.text("end")))
                PageNote(event.text("location"))
                PageNote(event.text("notes"))
                PageButton(session.cal("nessie.cancel")) { detail = null }
            }
            else -> {
                PageButton(session.cal(if (week) "view.day" else "view.week")) {
                    change("view" to "week".takeUnless { week })
                }
                PageButton(session.cal(if (week) "previousWeek" else "previousDay")) {
                    change("day" to dayFormat().format(day.shiftDays(-count).time))
                }
                NessieDateField(session.cal("view.label"), day.time, {
                    change("day" to dayFormat().format(it))
                }, locale = session.copy.locale)
                PageButton(session.cal("today")) { change("day" to null) }
                PageButton(session.cal(if (week) "nextWeek" else "nextDay")) {
                    change("day" to dayFormat().format(day.shiftDays(count).time))
                }
                NessieMenu(listOf(listOf(30, 60, 120).map { length ->
                    NessieMenuItem(session.cal("freeTime.minutes.$length"), isSelected = length == minutes) {
                        change("length" to length.toString().takeUnless { length == 60 })
                    }
                }), session.cal("freeTime.length")) { PageNote(session.cal("freeTime.minutes.$minutes")) }
                PageButton(session.cal("schedule.open")) {
                    draft = AndroidCalendarDraft(null, day.time, start = slots.firstOrNull()?.start)
                }
                val data = read.value ?: return@ClientsNativeScreen
                val calendars = data.rows("calendars")
                val focus = query["calendar"]
                if (focus != null || query["account"] != null || query["people"] != null) {
                    PageButton(session.cal("nessie.showAll")) {
                        change("calendar" to null, "account" to null, "people" to null)
                    }
                }
                for (offset in 0 until count) {
                    val start = first.shiftDays(offset).time
                    val end = first.shiftDays(offset + 1).time
                    NessieSection(title = java.text.DateFormat.getDateInstance(java.text.DateFormat.FULL,
                        session.copy.locale).format(start)) {
                        if (focus == null) {
                            val connected = people.count { it.text("calendar") == "connected" }
                            PageNote(session.copy.text("ClientsCalendar",
                                if (connected == 0) "freeTime.nobody" else "freeTime.checked",
                                "checked" to connected, "total" to people.size))
                            val dayRange = CalendarInterval(start, end)
                            slots.mapNotNull { it.intersect(dayRange) }.filter {
                                it.end.time - it.start.time >= minutes * 60_000L
                            }.forEach { available ->
                                PageButton(session.copy.date(wireTime(available.start)) + " · " +
                                    session.copy.date(wireTime(available.end))) {
                                    draft = AndroidCalendarDraft(null, start, start = available.start)
                                }
                            }
                        }
                        calendars.filter { focus == null || it.id == focus }.forEach { calendar ->
                            val name = calendar.text("name")
                            if (name.isNotBlank()) PageNote(name)
                            calendar.rows("events").filter { calendarEventOverlaps(it, start, end) }.forEach { row ->
                                NessieListRow(row.text("title"), subtitle = session.copy.date(row.text("start")), onClick = {
                                    if (calendar.optBoolean("canChange")) draft = AndroidCalendarDraft(calendar, start, row)
                                    else detail = row
                                })
                            }
                            if (calendar.optBoolean("canChange")) PageButton(session.cal("nessie.addEvent")) {
                                draft = AndroidCalendarDraft(calendar, start)
                            }
                        }
                        if (focus == null) data.rows("people").forEach { person ->
                            val connection = query["account"]
                            person.rows("events").filter {
                                calendarEventOverlaps(it, start, end) &&
                                    (connection == null || it.text("connectionId") == connection)
                            }.forEach { row ->
                                NessieListRow(row.text("title").ifEmpty { session.cal("busy") },
                                    subtitle = session.copy.date(row.text("start")), onClick = { detail = row })
                            }
                        }
                    }
                }
                data.rows("roster").forEach { person ->
                    val label = person.text("label").ifEmpty { person.text("name") }
                    if (label.isNotEmpty()) NessieListRow(label, onClick = {
                        change("people" to person.text("userId"), "view" to "week", "calendar" to null)
                    })
                }
                val connections = people.firstOrNull { it.optBoolean("self") }?.rows("connections").orEmpty()
                val accounts = directory.value?.rows("accounts").orEmpty().map { account ->
                    connections.firstOrNull { it.id == account.id } ?: account
                }
                CalendarConnections(session, accounts, actions) { account ->
                    change("account" to account, "people" to session.route.user, "view" to "week", "calendar" to null)
                }
                PageButton(session.cal("schedule.openAccounts")) { session.open("/settings/accounts?tab=mail") }
                CalendarAvailability(session, actions)
                CalendarManagement(session, calendars, directory.value?.rows("accounts").orEmpty().isNotEmpty(), actions) {
                    change("calendar" to it, "view" to "week")
                }
                PageButton(session.cal("tryAgain")) { actions.refresh() }
            }
        }
    }
}

private fun calendarEventOverlaps(event: JSONObject, start: Date, end: Date): Boolean {
    return calendarEventInterval(event)?.intersect(CalendarInterval(start, end)) != null
}

@Composable
private fun CalendarEditor(
    session: PageSession, draft: AndroidCalendarDraft, guest: String, roster: List<JSONObject>,
    minutes: Int, actions: PageActions, done: () -> Unit,
) {
    key(draft) {
        val event = draft.event
        val start = calendarDay(dayFormat().format(draft.date)).apply {
            set(Calendar.HOUR_OF_DAY, 9)
            draft.start?.let { time = it }
        }
        val end = (start.clone() as Calendar).apply { add(Calendar.MINUTE, minutes) }
        var title by remember { mutableStateOf(event?.text("title").orEmpty()) }
        var from by remember { mutableStateOf(event?.text("start")?.let(::calendarWireDate) ?: start.time) }
        var until by remember { mutableStateOf(event?.text("end")?.let(::calendarWireDate) ?: end.time) }
        var location by remember { mutableStateOf(event?.text("location").orEmpty()) }
        var notes by remember { mutableStateOf(event?.text("notes").orEmpty()) }
        var guests by remember { mutableStateOf(guest) }
        var allDay by remember { mutableStateOf(event?.optBoolean("allDay") == true) }
        var away by remember { mutableStateOf(event?.optBoolean("away") == true) }
        var deleting by remember { mutableStateOf(false) }
        var everyone by remember { mutableStateOf(event?.optBoolean("everyone") == true) }
        var attendees by remember {
            val ids = event?.optJSONArray("attendees")
            mutableStateOf((0 until (ids?.length() ?: 0)).mapNotNull { ids?.optString(it) }.toSet())
        }
        val meeting = draft.calendar == null
        val enabled = actions.busy == null
        NessieTextField(title, { title = it }, session.cal("nessie.event.title"), enabled = enabled)
        val dateMode = if (allDay) NessieDateMode.Date else NessieDateMode.DateTime
        NessieDateField(session.cal("nessie.event.start"), from, { if (enabled) from = it },
            mode = dateMode, locale = session.copy.locale)
        NessieDateField(session.cal("nessie.event.end"), until, { if (enabled) until = it },
            mode = dateMode, locale = session.copy.locale)
        NessieTextField(location, { location = it }, session.cal("nessie.event.place"), enabled = enabled)
        if (meeting) {
            NessieTextField(guests, { guests = it }, session.cal("schedule.guests"), enabled = enabled)
        } else {
            NessieTextArea(notes, { notes = it }, session.cal("nessie.event.notes"), enabled = enabled)
            NessieListRow(session.cal("nessie.event.allDay"), isSelected = allDay, onClick = { if (enabled) allDay = !allDay })
            if (draft.calendar?.text("kind") != "person") {
                NessieListRow(session.cal("nessie.event.away"), isSelected = away, onClick = {
                    if (enabled) away = !away
                })
                NessieListRow(session.cal("nessie.event.everyone"), isSelected = everyone, onClick = {
                    if (enabled) everyone = !everyone
                })
                if (!everyone) roster.forEach { person ->
                    val user = person.text("userId")
                    val name = person.text("label").ifEmpty { person.text("name") }
                    if (user.isNotEmpty() && name.isNotEmpty()) NessieListRow(name, isSelected = user in attendees, onClick = {
                        if (enabled) attendees = if (user in attendees) attendees - user else attendees + user
                    })
                }
            }
        }
        PageButton(session.cal(if (meeting) "schedule.create" else "nessie.event.save"),
            enabled && title.isNotBlank() && from < until) {
            actions.submit("event", session.cal("schedule.failed")) {
                val startWire = if (allDay) wireTime(calendarDay(dayFormat().format(from)).time) else wireTime(from)
                val endWire = if (allDay) wireTime(calendarDay(dayFormat().format(until)).time) else wireTime(until)
                val body = JSONObject().put("title", title.trim()).put("start", startWire).put("end", endWire)
                if (location.isNotBlank()) body.put("location", location.trim())
                if (meeting) {
                    body.put("guests", JSONArray(guests.split(',', ';').map(String::trim).filter(String::isNotEmpty)))
                    session.post("/api/v1/comms/calendar/meetings", body)
                } else {
                    body.put("allDay", allDay).put("away", away).put("notes", notes)
                    val personal = draft.calendar?.text("kind") == "person"
                    body.put("everyone", everyone && !personal)
                    body.put("attendees", JSONArray(if (personal || everyone) emptyList<String>() else attendees.sorted()))
                    if (event != null) session.exchange("$CALENDARS/events/${segment(event.id)}", "PUT", body)
                    else session.post("$CALENDARS/${segment(draft.calendar?.id.orEmpty())}/events", body)
                }
                actions.refresh()
                done()
            }
        }
        if (event != null) PageButton(session.cal(if (deleting) "nessie.event.removeAsk" else "nessie.event.remove"), enabled) {
            if (!deleting) deleting = true else actions.submit("delete", session.cal("tryAgain")) {
                session.exchange("$CALENDARS/events/${segment(event.id)}", "DELETE")
                actions.refresh()
                done()
            }
        }
        PageButton(session.cal("nessie.cancel"), enabled, done)
    }
}

@Composable
private fun CalendarManagement(
    session: PageSession, calendars: List<JSONObject>, hasProvider: Boolean, actions: PageActions, focus: (String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var project by remember { mutableStateOf("") }
    var rename by remember { mutableStateOf<JSONObject?>(null) }
    var replacement by remember { mutableStateOf("") }
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    val projects = readPage("calendar-projects", actions.version) {
        session.page("/api/v1/tasks/projects").rows("data").filter { it.isNull("archivedAt") }
    }
    NessieSection(title = session.cal("nessie.title")) {
        calendars.forEach { row ->
            NessieListRow(row.text("name"), onClick = { focus(row.id) })
            if (row.optBoolean("canChange") && row.text("kind") != "person") {
                NessieMenu(listOf(listOf(
                    NessieMenuItem(session.cal("nessie.rename")) { rename = row; replacement = row.text("name") },
                    NessieMenuItem(session.cal("nessie.remove"), destructive = true) { remove = row },
                )), row.text("name")) { PageNote(session.cal("nessie.title")) }
            }
        }
        rename?.let { row ->
            NessieTextField(replacement, { replacement = it }, session.cal("nessie.name"))
            PageButton(session.cal("nessie.save"), replacement.trim().length in 1..80 && actions.busy == null) {
                actions.submit("rename", session.cal("tryAgain")) {
                    session.exchange("$CALENDARS/${segment(row.id)}", "PATCH", JSONObject().put("name", replacement.trim()))
                    rename = null
                    actions.refresh()
                }
            }
            PageButton(session.cal("nessie.cancel")) { rename = null }
        }
        remove?.let { row ->
            PageNote(session.copy.text("ClientsCalendar", "nessie.removeAsk", "name" to row.text("name")))
            PageButton(session.cal("nessie.removeConfirm"), actions.busy == null) {
                actions.submit("remove", session.cal("tryAgain")) {
                    session.exchange("$CALENDARS/${segment(row.id)}", "DELETE")
                    remove = null
                    actions.refresh()
                }
            }
            PageButton(session.cal("nessie.cancel")) { remove = null }
        }
        if (!hasProvider && calendars.none { it.optBoolean("mine") }) {
            PageButton(session.cal("nessie.keepOwn"), actions.busy == null) {
                actions.submit("calendar", session.cal("tryAgain")) {
                    session.post(CALENDARS, JSONObject().put("kind", "person"))
                    actions.refresh()
                }
            }
        }
        NessieTextField(name, { name = it }, session.cal("nessie.name"))
        if (projects.failed) NessieErrorState(session.cal("tryAgain"), onRetry = actions::refresh)
        val available = projects.value.orEmpty()
        if (available.isNotEmpty()) {
            val selected = available.firstOrNull { it.id == project }
            NessieMenu(listOf(listOf(NessieMenuItem(session.cal("nessie.forTeam")) { project = "" }) +
                available.map { row -> NessieMenuItem(row.text("label").ifEmpty { row.text("name") }) { project = row.id } }),
                session.cal("nessie.for")) {
                PageNote(selected?.text("label")?.ifEmpty { selected.text("name") } ?: session.cal("nessie.forTeam"))
            }
        }
        PageButton(session.cal("nessie.create"), name.trim().length in 1..80 && actions.busy == null) {
            actions.submit("calendar", session.cal("tryAgain")) {
                val payload = JSONObject().put("kind", if (project.isEmpty()) "team" else "project").put("name", name.trim())
                if (project.isNotEmpty()) payload.put("projectId", project)
                session.post(CALENDARS, payload)
                name = ""
                actions.refresh()
            }
        }
    }
}

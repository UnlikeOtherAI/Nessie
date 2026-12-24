package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

private const val CALENDARS = "/api/v1/comms/calendars"
internal fun PageSession.cal(key: String) = copy.text("ClientsCalendar", key)
internal fun PageSession.calendarName(calendar: JSONObject) =
    if (calendar.text("kind") == "person") cal("nessie.kind.person") else calendar.text("name")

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
        "from" to wireTime(first.time), "to" to wireTime(first.shiftDays(count).time),
        "people" to query["people"].takeIf { query["calendar"] == null || query["account"] != null },
    ))
    var draft by remember(session.route.address) { mutableStateOf<AndroidCalendarDraft?>(null) }
    // A 401 starts same-owner credential renewal. Preserve the open editor while that
    // happens. Only an authoritative 403/404 or retirement destroys an active draft.
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = draft == null) { session.get(path) }
    LaunchedEffect(read.accessLost) { if (read.accessLost) draft = null }
    val directory = readPage(CALENDARS, actions.version) { session.get(CALENDARS) }
    val hoursPath = "/api/v1/workflows/settings/scoped?scope=user&keys=person.workingHours"
    val hours = readPage(hoursPath, actions.version) {
        session.get(hoursPath).rows("settings").firstOrNull()?.optJSONObject("value") ?: JSONObject()
    }
    val minutes = query["length"]?.toIntOrNull()?.takeIf { it in setOf(30, 60, 120) } ?: 60
    val people = read.value?.rows("people").orEmpty()
    val now by produceState(Date()) {
        while (true) {
            value = Date()
            delay(60_000L - value.time % 60_000L)
        }
    }
    val slots = calendarFreeTime(people, hours.value?.takeUnless { it.length() == 0 },
        CalendarInterval(first.time, first.shiftDays(count).time), minutes, now)
    HoldLaunchPush(session, draft != null)
    RefreshVisiblePage(session, read.loading || directory.loading || hours.loading || actions.busy != null) {
        actions.refresh()
    }
    if (!read.accessLost) InboxLive(session, "calendar:$path", 120_000L, read.loading || actions.busy != null) {
        actions.refresh()
    }
    var consumed by remember(session.route.address) { mutableStateOf(false) }
    var invited by remember(session.route.address, read.accessLost) { mutableStateOf<Int?>(null) }
    fun schedule() {
        val start = slots.firstOrNull()?.start ?: Date((System.currentTimeMillis() + 3_599_999) / 3_600_000 * 3_600_000)
        draft = AndroidCalendarDraft(null, day.time, start = start)
    }
    val prepared = read.value != null && !read.loading && !hours.loading && !directory.loading
    LaunchedEffect(prepared, session.route.address) {
        if (prepared && !consumed && query["schedule"] == "1") {
            consumed = true
            schedule()
        }
    }
    // Guest and availability disclosure can change on the next authoritative read.
    var detail by remember(path, read.accessLost) { mutableStateOf<CalendarSelection?>(null) }
    val event = read.value?.let { detail?.resolve(it, session) }
    LaunchedEffect(detail, read.value) {
        if (detail != null && read.value != null && event == null) detail = null
    }

    fun change(vararg changes: Pair<String, String?>) = session.open(clientsQuery("/calendar", query + changes))

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.copy("Something went wrong")) {
        val edit = draft
        if (edit?.event != null && read.value != null && read.value.rows("calendars").none { calendar ->
                calendar.id == edit.calendar?.id && calendar.optBoolean("canChange") &&
                    calendar.rows("events").any { it.id == edit.event.id }
            }) {
            LaunchedEffect(edit) { draft = null }
            return@ClientsNativeScreen
        }
        fun dismiss() {
            if (actions.busy != null) return
            draft = null
            detail = null
            invited = null
            if (consumed) change("schedule" to null, "guest" to null)
        }
        if (edit != null) {
            val title = session.cal(when {
                edit.calendar == null -> "schedule.title"
                edit.event != null -> "nessie.event.edit"
                else -> "nessie.event.new"
            })
            NessieSheet(title, true, ::dismiss, size = NessieSheetSize.Large) {
                if (read.failed) NessieErrorState(session.copy("Something went wrong"),
                    layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
                CalendarEditor(
                    session, edit, query["guest"].orEmpty(), read.value?.rows("roster").orEmpty(), minutes, actions,
                    people, read.loading || read.failed, read.value?.rows("calendars").orEmpty(),
                ) { count ->
                    draft = null
                    invited = count
                    if (count == null && consumed) change("schedule" to null, "guest" to null)
                }
            }
        } else if (event != null) {
            NessieSheet(session.eventTitle(event), true, ::dismiss, size = NessieSheetSize.Large) {
                CalendarEventDetails(session, event, read.value?.rows("roster").orEmpty(), people)
            }
        } else invited?.let { count ->
            NessieSheet(session.cal("schedule.title"), true, ::dismiss) {
                val category = android.icu.text.PluralRules.forLocale(session.copy.locale).select(count.toDouble())
                val key = "ClientsCalendar:The meeting is on your calendar and %lld guests were invited."
                val label = session.copy("$key:$category", count)
                PageNote(when {
                    count == 0 -> session.cal("schedule.createdAlone")
                    label == "$key:$category" -> session.copy("$key:other", count)
                    else -> label
                })
                PageButton(session.copy("Done"), actions.busy == null, ::dismiss)
            }
        }
        read.value?.let { data ->
            NessiePageMargin {
                NessieSegmentedControl(session.cal("view.label"), week,
                    { selected -> change("view" to if (selected) "week" else null) },
                    listOf(NessieOption(false, session.cal("view.day")), NessieOption(true, session.cal("view.week"))))
            }
            NessiePageMargin {
                LocalDateTimeRow(session.copy, session.copy("Date"), day.time, {
                    change("day" to dayFormat().format(it))
                })
            }
            NessieChipStrip {
                NessieChip(session.cal(if (week) "previousWeek" else "previousDay"),
                    onClick = { change("day" to dayFormat().format(day.shiftDays(-count).time)) })
                NessieChip(session.cal("today"), onClick = { change("day" to null) })
                NessieChip(session.cal(if (week) "nextWeek" else "nextDay"),
                    onClick = { change("day" to dayFormat().format(day.shiftDays(count).time)) })
            }
            NessiePageMargin {
                val length = session.cal("freeTime.length")
                NessieFormField(length) {
                    NessieSelect(length, minutes, { selected ->
                        change("length" to selected.toString().takeUnless { selected == 60 })
                    }, listOf(30, 60, 120).map { NessieOption(it, session.cal("freeTime.minutes.$it")) })
                }
            }
            PageButton(session.cal("schedule.open")) {
                schedule()
            }
            val calendars = data.rows("calendars")
            val connections = people.firstOrNull { it.optBoolean("self") }?.rows("connections").orEmpty()
            val accounts = directory.value?.rows("accounts").orEmpty().map { account ->
                connections.firstOrNull { it.id == account.id } ?: account
            }
            val focus = query["calendar"]
            if (focus != null || query["account"] != null) {
                val focusedName = calendars.firstOrNull { it.id == focus }?.let(session::calendarName)
                    ?: accounts.firstOrNull { it.id == query["account"] }?.text("account")
                if (!focusedName.isNullOrBlank()) NessieText(focusedName, role = NessieTextRole.LabelStrong)
                PageButton(session.cal("nessie.showAll")) {
                    if (query["account"] == null) change("calendar" to null)
                    else change("account" to null, "view" to null, "people" to null, "calendar" to null)
                }
            }
            for (offset in 0 until count) {
                val start = first.shiftDays(offset).time
                val end = first.shiftDays(offset + 1).time
                NessieSection(title = java.text.DateFormat.getDateInstance(java.text.DateFormat.FULL,
                    session.copy.locale).format(start)) {
                    CalendarDayTimeline(session, CalendarInterval(start, end), people, calendars,
                        focus, query["account"], slots, minutes, now,
                        onPerson = { change("view" to "week", "people" to it, "account" to null, "calendar" to null) },
                        onFree = { draft = AndroidCalendarDraft(null, start, start = it) },
                        onEvent = { row, calendar, selection ->
                            if (calendar?.optBoolean("canChange") == true) draft = AndroidCalendarDraft(calendar, start, row)
                            else detail = selection
                        })
                    calendars.filter { (focus == null || it.id == focus) && it.optBoolean("canChange") }.forEach { calendar ->
                        NessieListRow(session.cal("nessie.addEvent"), subtitle = session.calendarName(calendar),
                            onClick = { draft = AndroidCalendarDraft(calendar, start) })
                    }
                }
            }
            val roster = data.rows("roster").filter { it.text("userId").isNotEmpty() }
            val ids = roster.map { it.text("userId") }.toSet()
            val selected = query["people"].orEmpty().split(',').filter(String::isNotBlank).toSet()
            if (selected.isNotEmpty()) PageButton(session.cal("people.showEveryone")) { change("people" to null) }
            roster.forEach { person ->
                val id = person.text("userId")
                val included = selected.isEmpty() || id in selected
                NessieListRow(session.calendarPerson(person), isSelected = included,
                    accessory = if (included) NessieRowAccessory.Check else null,
                    onClick = { change("people" to calendarSelection(ids, selected, id)) })
            }
            CalendarConnections(session, accounts, actions) { account ->
                change("account" to account, "people" to session.route.user, "view" to "week", "calendar" to null)
            }
            PageButton(session.cal("schedule.openAccounts")) { session.open("/settings/accounts?tab=mail") }
            CalendarAvailability(session, actions)
            CalendarManagement(session, calendars, directory.value?.rows("accounts").orEmpty().isNotEmpty(), actions) {
                change("calendar" to it, "view" to "week", "account" to null,
                    "people" to query["people"].takeIf { query["account"] == null })
            }
            if (!read.failed) PageButton(session.copy("Refresh"), !read.loading) { actions.refresh() }
        }
    }
}

@Composable
private fun CalendarEditor(
    session: PageSession, draft: AndroidCalendarDraft, guest: String, roster: List<JSONObject>,
    minutes: Int, actions: PageActions, people: List<JSONObject>, loadingPeople: Boolean,
    calendars: List<JSONObject>, done: (Int?) -> Unit,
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
        var until by remember {
            val exclusive = event?.text("end")?.let(::calendarWireDate)
            mutableStateOf(exclusive?.let { calendarLastDay(it, event?.optBoolean("allDay") == true) } ?: end.time)
        }
        var location by remember { mutableStateOf(event?.text("location").orEmpty()) }
        var notes by remember { mutableStateOf(event?.text("notes").orEmpty()) }
        var guestText by remember { mutableStateOf<String?>(null) }
        var refusal by remember { mutableStateOf<String?>(null) }
        var unconfirmed by remember { mutableStateOf<CalendarInterval?>(null) }
        var allDay by remember { mutableStateOf(event?.optBoolean("allDay") == true) }
        var away by remember { mutableStateOf(event?.optBoolean("away") == true) }
        var deleting by remember { mutableStateOf(false) }
        var everyone by remember { mutableStateOf(event?.optBoolean("everyone") == true) }
        var attendees by remember {
            val ids = event?.optJSONArray("attendees")
            mutableStateOf((0 until (ids?.length() ?: 0)).mapNotNull { ids?.optString(it) }.toSet())
        }
        val meeting = draft.calendar == null
        val writable = calendars.filter { it.optBoolean("canChange") }
        var calendarId by remember { mutableStateOf(draft.calendar?.id.orEmpty()) }
        val destination = writable.firstOrNull { it.id == calendarId }
        val personal = destination?.text("kind") == "person"
        val others = people.filter { meeting && !it.optBoolean("self") && it.text("userId") != session.route.user }
        val ids = others.map { it.text("userId") }.toSet()
        val addresses = readPage(ids, actions.version) { session.calendarGuests(ids) }
        val loadingGuests = meeting && (loadingPeople || ids.isNotEmpty() && addresses.loading)
        val suggested = ids.mapNotNull { addresses.value?.get(it) } + guest
        val guests = guestText ?: suggested.filter(String::isNotBlank).joinToString(", ")
        val enabled = actions.busy == null && !loadingPeople && unconfirmed == null
        if (!meeting && event == null) NessiePageMargin {
            val label = session.cal("nessie.event.calendar")
            NessieFormField(label) {
                NessieSelect(label, destination?.id, { calendarId = it },
                    writable.map { NessieOption(it.id, session.calendarName(it)) }, enabled = enabled)
            }
        }
        NessiePageMargin {
            NessieTextField(title, { title = it }, session.cal("nessie.event.title"), enabled = enabled)
        }
        val dateMode = if (allDay) NessieDateMode.Date else NessieDateMode.DateTime
        NessiePageMargin {
            LocalDateTimeRow(session.copy, session.cal("nessie.event.start"), from, { if (enabled) from = it },
                mode = dateMode)
        }
        NessiePageMargin {
            LocalDateTimeRow(session.copy, session.cal("nessie.event.end"), until, { if (enabled) until = it },
                mode = dateMode)
        }
        NessiePageMargin {
            NessieTextField(location, { location = it }, session.cal("nessie.event.place"), enabled = enabled)
        }
        if (meeting) {
            NessiePageMargin {
                val label = session.cal("schedule.guests")
                NessieFormField(label, help = session.cal("schedule.guestsHelp")) {
                    NessieTextArea(guests, { guestText = it }, label, enabled = enabled && !loadingGuests)
                }
                val missing = others.filter { addresses.value?.get(it.text("userId")) == null }
                if (loadingGuests) NessieSpinner(label = session.copy("Loading…"))
                else if (missing.isNotEmpty() && guestText == null) {
                    val names = missing.joinToString(", ") { session.calendarPerson(it) }
                    NessieNotice(session.copy.text("ClientsCalendar", "schedule.noAddress", "names" to names))
                }
                refusal?.let { reason ->
                    NessieNotice(session.cal("schedule.refusal.$reason"), tone = NessieTone.Warning)
                    PageButton(session.cal("schedule.openAccounts")) { session.open("/settings/accounts?tab=mail") }
                }
            }
            if (actions.busy != "event") unconfirmed?.let { attempt ->
                CalendarMeetingCheck(session, attempt, actions) { unconfirmed = null }
            }
        } else {
            NessiePageMargin {
                NessieTextArea(notes, { notes = it }, session.cal("nessie.event.notes"), enabled = enabled)
            }
            NessieListRow(session.cal("nessie.event.allDay"), isSelected = allDay, onClick = { if (enabled) allDay = !allDay })
            if (!personal) {
                NessieListRow(session.cal("nessie.event.away"), isSelected = away, onClick = {
                    if (enabled) away = !away
                })
                NessieListRow(session.cal("nessie.event.everyone"), isSelected = everyone, onClick = {
                    if (enabled) everyone = !everyone
                })
                if (!everyone) roster.forEach { person ->
                    val user = person.text("userId")
                    if (user.isNotEmpty()) NessieListRow(session.calendarPerson(person), isSelected = user in attendees, onClick = {
                        if (enabled) attendees = if (user in attendees) attendees - user else attendees + user
                    })
                }
            }
        }
        val bounds = calendarBounds(from, until, allDay)
        PageButton(session.cal(if (meeting) "schedule.create" else "nessie.event.save"),
            enabled && (meeting || destination != null) && !loadingGuests && title.isNotBlank() && bounds.start < bounds.end) {
            if (unconfirmed != null) return@PageButton
            actions.submit("event", session.cal("schedule.failed")) {
                val startWire = wireTime(bounds.start)
                val endWire = wireTime(bounds.end)
                val body = JSONObject().put("title", title.trim()).put("start", startWire).put("end", endWire)
                if (location.isNotBlank()) body.put("location", location.trim())
                var invited: Int? = null
                if (meeting) {
                    body.put("guests", JSONArray(guestAddresses(guests)))
                    guestText = guests
                    refusal = null
                    unconfirmed = bounds
                    try {
                        invited = meetingReceipt(session.post(CALENDAR_MEETINGS, body)) ?: return@submit
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: PageFailure) {
                        if (meetingWasRejected(failure.code, failure.detail?.text("code"))) {
                            unconfirmed = null
                            refusal = failure.calendarRefusal() ?: throw failure
                        }
                        return@submit
                    } catch (_: Exception) {
                        // A lost or malformed response can leave a meeting on the provider calendar.
                        return@submit
                    }
                } else {
                    body.put("allDay", allDay).put("away", !personal && away).put("notes", notes)
                    body.put("everyone", everyone && !personal)
                    body.put("attendees", JSONArray(if (personal || everyone) emptyList<String>() else attendees.sorted()))
                    if (event != null) session.exchange("$CALENDARS/events/${segment(event.id)}", "PUT", body)
                    else session.post("$CALENDARS/${segment(calendarId)}/events", body)
                }
                actions.refresh()
                done(invited)
            }
        }
        if (event != null && destination != null) PageButton(session.cal(if (deleting) "nessie.event.removeAsk" else "nessie.event.remove"), enabled) {
            if (!deleting) deleting = true else actions.submit("delete", session.cal("tryAgain")) {
                session.exchange("$CALENDARS/events/${segment(event.id)}", "DELETE")
                actions.refresh()
                done(null)
            }
        }
        PageButton(session.cal("nessie.cancel"), actions.busy == null) { done(null) }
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
            NessieListRow(session.calendarName(row), onClick = { focus(row.id) })
            if (row.optBoolean("canChange") && row.text("kind") != "person") {
                NessieMenu(listOf(listOf(
                    NessieMenuItem(session.cal("nessie.rename")) { rename = row; replacement = row.text("name") },
                    NessieMenuItem(session.cal("nessie.remove"), destructive = true) { remove = row },
                )), row.text("name")) { PageNote(session.cal("nessie.title")) }
            }
        }
        rename?.let { row ->
            NessiePageMargin {
                NessieTextField(replacement, { replacement = it }, session.cal("nessie.name"))
            }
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
        NessiePageMargin {
            NessieTextField(name, { name = it }, session.cal("nessie.name"))
        }
        if (projects.failed) NessieErrorState(session.copy("Something went wrong"), onRetry = actions::refresh)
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

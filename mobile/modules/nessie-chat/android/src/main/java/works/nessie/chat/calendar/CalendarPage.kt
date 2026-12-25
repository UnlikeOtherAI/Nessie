package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

internal const val CALENDARS = "/api/v1/comms/calendars"
internal fun PageSession.cal(key: String) = copy.text("ClientsCalendar", key)
internal fun PageSession.calendarName(calendar: JSONObject) =
    if (calendar.text("kind") == "person") cal("nessie.kind.person") else planCalendarName(calendar)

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

/** Team: who is free, and when everybody is. Arranging a meeting starts here. */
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
    var draft by remember(session.route.address) { mutableStateOf<MeetingDraft?>(null) }
    var adding by remember(session.route.address) { mutableStateOf<PlanForm?>(null) }
    // A 401 starts same-owner credential renewal. Preserve the open editor while that
    // happens. Only an authoritative 403/404 or retirement destroys an active draft.
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = draft == null) { session.get(path) }
    LaunchedEffect(read.accessLost) { if (read.accessLost) draft = null }
    val directory = readPage(CALENDARS, actions.version) { session.get(CALENDARS) }
    val hoursPath = calendarSettingsPath(WORKING_HOURS, TIME_ZONE)
    val hours = readPage(hoursPath, actions.version) { session.get(hoursPath) }
    rememberFirstHours(session, hours, actions)
    val minutes = query["length"]?.toIntOrNull()?.takeIf { it in setOf(30, 60, 120) } ?: 60
    val people = read.value?.rows("people").orEmpty()
    val now by produceState(Date()) {
        while (true) {
            value = Date()
            delay(60_000L - value.time % 60_000L)
        }
    }
    val slots = calendarFreeTime(people, hours.value?.let(::ownWorkingHours),
        CalendarInterval(first.time, first.shiftDays(count).time), minutes, now)
    HoldLaunchPush(session, draft != null || adding != null)
    RefreshVisiblePage(session, read.loading || directory.loading || hours.loading || actions.busy != null) {
        actions.refresh()
    }
    if (!read.accessLost) InboxLive(session, "calendar:$path", 120_000L, read.loading || actions.busy != null) {
        actions.refresh()
    }
    var personQuery by remember { mutableStateOf("") }
    var consumed by remember(session.route.address) { mutableStateOf(false) }
    var invited by remember(session.route.address, read.accessLost) { mutableStateOf<Int?>(null) }
    fun schedule() {
        val start = slots.firstOrNull()?.start ?: Date((System.currentTimeMillis() + 3_599_999) / 3_600_000 * 3_600_000)
        draft = MeetingDraft(day.time, start)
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

    fun change(vararg changes: Pair<String, String?>) = session.open(clientsQuery("/calendar", query + ("tab" to "team") + changes))

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.copy("Something went wrong")) {
        val edit = draft
        fun dismiss() {
            if (actions.busy != null) return
            draft = null
            detail = null
            invited = null
            if (consumed) change("schedule" to null, "guest" to null)
        }
        if (edit != null) {
            NessieSheet(session.cal("schedule.title"), true, ::dismiss, size = NessieSheetSize.Large) {
                if (read.failed) NessieErrorState(session.copy("Something went wrong"),
                    layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
                MeetingEditor(session, edit, query["guest"].orEmpty(), minutes, actions, people, read.loading || read.failed) { count ->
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
        adding?.let { form ->
            CalendarEventEditor(session, form, null, { adding = null }) {
                adding = null
                actions.refresh()
            }
        }
        CalendarTabs(session, "team")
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
                        onFree = { draft = MeetingDraft(start, it) },
                        onEvent = { row, calendar, selection ->
                            // An event kept in Nessie has a page of its own; one of a connected calendar says what it may here.
                            val kept = row.text("eventId").ifEmpty { if (calendar != null) row.id else "" }
                            if (kept.isNotEmpty()) session.open(calendarEventAddress(kept)) else detail = selection
                        })
                    calendars.filter { (focus == null || it.id == focus) && it.optBoolean("canChange") }.forEach { calendar ->
                        NessieListRow(session.cal("nessie.addEvent"), subtitle = session.calendarName(calendar),
                            onClick = {
                                val at = start.atPlanHour(9)
                                adding = PlanForm("event", calendar.id, at, Date(at.time + 3_600_000))
                            })
                    }
                }
            }
            CalendarLegend(session, showsFreeTime = focus == null)
            val roster = data.rows("roster").filter { it.text("userId").isNotEmpty() }
            val ids = roster.map { it.text("userId") }.toSet()
            val selected = query["people"].orEmpty().split(',').filter(String::isNotBlank).toSet()
            if (selected.isNotEmpty()) PageButton(session.cal("people.showEveryone")) { change("people" to null) }
            if (roster.size > 8) NessiePageMargin {
                NessieSearchField(personQuery, { personQuery = it }, placeholder = session.cal("people.search"))
            }
            val named = calendarPeopleNamed(roster, personQuery, session::calendarPerson)
            if (named.isEmpty() && roster.isNotEmpty()) PageNote(session.cal("people.noMatch"))
            named.forEach { person ->
                val id = person.text("userId")
                val included = selected.isEmpty() || id in selected
                NessieListRow(session.calendarPerson(person), isSelected = included,
                    accessory = if (included) NessieRowAccessory.Check else null,
                    onClick = { change("people" to calendarSelection(ids, selected, id)) })
            }
            if (!read.failed) PageButton(session.copy("Refresh"), !read.loading) { actions.refresh() }
        }
    }
}

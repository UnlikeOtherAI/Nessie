package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Calendar
import java.util.Date

/**
 * The event sheet's fields as values, and what saving them sends. The rules
 * are the web's (`event-form.ts`): what each kind asks for, what a new crew
 * brings, and that a change sends only what differs. Pure, so they are tested
 * without a screen.
 */
internal data class PlanTravel(
    val on: Boolean = false, val minutes: String = "30", val place: String = "", val location: String = "",
    val driver: String = "", val km: String = "",
)
internal data class PlanRepeat(
    val every: String = "never", val interval: String = "1", val days: List<String> = emptyList(),
    val on: String = "4", val off: String = "4",
    /** The last day it may start on, as a day key. */
    val until: String = "",
)
internal data class PlanTicket(val id: String, val title: String)
internal data class PlanCustomer(val provider: String, val teamId: String, val objectId: String, val recordId: String) {
    val json: JSONObject get() = JSONObject().put("provider", provider).put("teamId", teamId)
        .put("objectId", objectId).put("recordId", recordId)
    /** The record as `calendar/linked` asks for it. */
    val key get() = "$provider:${segment(objectId)}:${segment(recordId)}"
    val scope get() = ClientsRecordScope("objects", provider, teamId, objectId)
    val address get() = scope.detail(objectId, recordId)
    val recordPath get() = scope.recordPath(recordId)

    companion object {
        fun of(row: JSONObject?): PlanCustomer? = row?.let {
            PlanCustomer(it.text("provider"), it.text("teamId"), it.text("objectId"), it.text("recordId"))
        }
    }
}

internal class PlanCustomerResults {
    data class Match(val customer: PlanCustomer, val name: String)
    var failed = false
    var hasDirectory = false
        private set
    val matches = mutableListOf<Match>()

    fun include(page: JSONObject) {
        val scopes = page.rows("scopes")
        if (scopes.isNotEmpty()) hasDirectory = true
        if (scopes.any { it.text("status") != "ready" }) failed = true
        for (row in page.rows("records")) {
            val id = PlanCustomer(row.text("provider"), row.text("teamId"), row.text("objectId"), row.id)
            matches.add(Match(id, row.text("displayName")))
        }
    }
}

internal data class PlanForm(
    val kind: String,
    /** A calendar's id, or `mine` or `schedule`: the two that are made with their first event. */
    val calendar: String,
    val start: Date,
    /** The end as its field shows it: an all-day event names its last day. */
    val end: Date,
    val allDay: Boolean = false,
    val title: String = "",
    val everyone: Boolean = false,
    val attendees: List<String> = emptyList(),
    val away: Boolean = false,
    val crew: String = "",
    val lead: String = "",
    val headcount: String = "",
    val breakMinutes: String = "",
    val project: String = "",
    val ticket: PlanTicket? = null,
    val customer: PlanCustomer? = null,
    val place: String = "",
    val location: String = "",
    val fromPlace: String = "",
    val fromLocation: String = "",
    val km: String = "",
    val bookables: List<String> = emptyList(),
    val there: PlanTravel = PlanTravel(),
    val back: PlanTravel = PlanTravel(),
    val repeat: PlanRepeat = PlanRepeat(days = listOf(planWeekday(start)), until = planDayKey(start.plusPlanDays(28))),
    val notes: String = "",
) {
    val bounds: CalendarInterval get() = calendarBounds(start, end, allDay)
}

internal fun planWeekday(day: Date): String =
    weekdays[(Calendar.getInstance().also { it.time = day }.get(Calendar.DAY_OF_WEEK) + 5) % 7]

/** When something planned with no day on screen starts: a shift tomorrow morning, anything else at the next full hour. */
internal fun nextPlanSpan(kind: String, now: Date): CalendarInterval {
    if (kind == "shift") {
        val day = startOfPlanDay(now).plusPlanDays(1)
        return CalendarInterval(day.atPlanHour(8), day.atPlanHour(16))
    }
    val hour = Calendar.getInstance().also {
        it.time = now
        it.set(Calendar.MINUTE, 0)
        it.set(Calendar.SECOND, 0)
        it.set(Calendar.MILLISECOND, 0)
        it.add(Calendar.HOUR_OF_DAY, 1)
    }.time
    return CalendarInterval(hour, Date(hour.time + 3_600_000))
}

private fun whole(event: JSONObject, key: String) = if (event.isNull(key)) "" else event.optInt(key).toString()
private fun kilometres(event: JSONObject, key: String): String {
    if (event.isNull(key)) return ""
    val value = event.optDouble(key)
    return if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()
}

private fun travelOf(journey: JSONObject?, leg: String): PlanTravel {
    val span = journey?.let(::calendarEventInterval) ?: return PlanTravel()
    val there = leg == "there"
    return PlanTravel(true, ((span.end.time - span.start.time) / 60_000).toString(),
        journey.optJSONObject(if (there) "fromPlace" else "place")?.id.orEmpty(),
        journey.text(if (there) "fromLocation" else "location"), journey.text("leadUserId"), kilometres(journey, "distanceKm"))
}

/** The form of an event that is there, with the journeys beside it. */
internal fun planFormOf(detail: JSONObject): PlanForm? {
    val event = detail.obj("event")
    val span = calendarEventInterval(event) ?: return null
    val allDay = event.optBoolean("allDay")
    val journeys = detail.rows("journeys")
    val form = PlanForm(event.text("kind").ifEmpty { "event" }, event.text("calendarId"), span.start,
        calendarLastDay(span.end, allDay), allDay, event.text("title"), event.optBoolean("everyone"), peopleOn(event),
        event.optBoolean("away"), event.optJSONObject("crew")?.id.orEmpty(), event.text("leadUserId"),
        whole(event, "headcount"), whole(event, "breakMinutes"), event.optJSONObject("project")?.id.orEmpty(),
        event.optJSONObject("task")?.let { PlanTicket(it.id, it.text("title")) }, PlanCustomer.of(event.optJSONObject("client")),
        event.optJSONObject("place")?.id.orEmpty(), event.text("location"), event.optJSONObject("fromPlace")?.id.orEmpty(),
        event.text("fromLocation"), kilometres(event, "distanceKm"), event.rows("bookables").map { it.id },
        travelOf(journeys.firstOrNull { it.text("leg") == "there" }, "there"),
        travelOf(journeys.firstOrNull { it.text("leg") == "back" }, "back"), notes = event.text("notes"))
    val repeat = event.optJSONObject("repeat") ?: return form
    return form.copy(repeat = form.repeat.copy(every = repeat.text("every"), until = repeat.text("until"),
        interval = whole(repeat, "interval").ifEmpty { "1" },
        days = repeat.cardStrings("days").ifEmpty { form.repeat.days },
        on = whole(repeat, "on").ifEmpty { "4" }, off = whole(repeat, "off").ifEmpty { "4" }))
}

/** What the sheet asks for. A person's own calendar names nobody; travel to a shift is the shift's to say. */
internal data class PlanFields(val kind: String, val personal: Boolean, val leg: String? = null) {
    val ofShift = leg != null
    val editableStart = leg != "back"
    val editableEnd = leg != "there"
    val people = !personal && !ofShift
    val crew = people && kind != "block"
    val lead = when {
        personal -> null
        kind == "journey" -> "field.driver"
        kind == "shift" && !ofShift -> "field.lead"
        else -> null
    }
    val headcount = kind == "shift"
    val away = kind == "event" && !personal
    val links = !ofShift
    val from = kind == "journey"
    val bookables = !ofShift && kind != "block"
    val travel = kind == "shift"
    val repeat = !ofShift
}

/** The kinds a calendar can hold: a shift is work somebody is put on, so a person's own calendar has none. */
internal fun planKinds(personal: Boolean): List<String> =
    if (personal) listOf("block", "event", "journey") else listOf("event", "shift", "journey")

/** A new start keeps the length: the end moves with it. A weekly repeat on the day it started on follows that day. */
internal fun PlanForm.withStart(next: Date): PlanForm {
    val days = repeat.days
    val follows = days == listOf(planWeekday(start))
    val moved = when {
        end < start -> end
        allDay -> {
            // Whole days are counted as days: one of them is 23 or 25 hours long when the clocks change.
            val zone = ZoneId.systemDefault()
            val length = ChronoUnit.DAYS.between(
                start.toInstant().atZone(zone).toLocalDate(), end.toInstant().atZone(zone).toLocalDate())
            Date.from(next.toInstant().atZone(zone).plusDays(length).toInstant())
        }
        else -> Date(next.time + (end.time - start.time))
    }
    return copy(start = next, end = moved,
        repeat = if (follows) repeat.copy(days = listOf(planWeekday(next))) else repeat)
}

/** The plan as the sheet reads it: the reader's own calendar and the shifts have a name of their own until they exist. */
internal class PlanAround(val schedule: JSONObject) {
    val calendars = schedule.rows("calendars")
    val own = calendars.firstOrNull { it.optBoolean("mine") }?.id
    val shifts = schedule.text("scheduleCalendarId").ifEmpty { "schedule" }
    val people = schedule.rows("people")
    val places = schedule.rows("places")
    val crews = schedule.rows("crews")
    val bookables = schedule.rows("bookables")
    fun personal(form: PlanForm) = form.calendar == "mine" || own != null && form.calendar == own

    /** Another kind goes where that kind is kept: a shift with the shifts, time for oneself on one's own calendar. */
    fun withKind(form: PlanForm, kind: String): PlanForm {
        val mine = own ?: "mine"
        val personal = personal(form)
        val calendar = when {
            kind == "block" -> mine
            personal && kind !in planKinds(true) -> shifts
            kind == "event" || !personal -> form.calendar
            else -> mine
        }
        return form.copy(kind = kind, calendar = calendar)
    }

    fun withCalendar(form: PlanForm, calendar: String): PlanForm {
        val kinds = planKinds(calendar == "mine" || calendar == own)
        return form.copy(calendar = calendar, kind = if (form.kind in kinds) form.kind else "event")
    }

    private fun peopleOf(crew: JSONObject?): List<String> =
        crew?.let { it.cardStrings("members") + listOf(it.text("leadUserId")).filter(String::isNotEmpty) }.orEmpty()

    /** A crew brings its people, who leads them, and what they take. The crew before it takes its own away. */
    fun withCrew(form: PlanForm, id: String): PlanForm {
        val before = crews.firstOrNull { it.id == form.crew }
        val kept = form.attendees - peopleOf(before).toSet()
        val taken = form.bookables - before?.cardStrings("bookableIds").orEmpty().toSet()
        val crew = crews.firstOrNull { it.id == id } ?: return form.copy(crew = "", attendees = kept, bookables = taken,
            lead = form.lead.takeIf { it in kept }.orEmpty())
        return form.copy(crew = id, everyone = false, lead = crew.text("leadUserId"),
            attendees = (peopleOf(crew) + kept).distinct(),
            bookables = (taken + crew.cardStrings("bookableIds")).distinct())
    }

    /** The way between two places takes what it last took, until somebody says otherwise. */
    fun withWayFrom(form: PlanForm, way: PlanTravel, place: String, location: String): PlanTravel {
        val next = way.copy(place = place, location = location)
        if (place.isEmpty() || form.place.isEmpty()) return next
        val known = schedule.rows("travel").firstOrNull {
            setOf(it.text("fromPlaceId"), it.text("toPlaceId")) == setOf(place, form.place)
        } ?: return next
        return next.copy(minutes = known.optInt("minutes").toString(), km = kilometres(known, "distanceKm").ifEmpty { next.km })
    }

    /** The way back is the way there, turned round, and a crew sets out from its own place. */
    fun withWay(form: PlanForm, way: PlanTravel, other: PlanTravel, on: Boolean): PlanTravel {
        if (!on || way.place.isNotEmpty() || way.location.isNotEmpty()) return way.copy(on = on)
        if (other.on) return other
        val base = crews.firstOrNull { it.id == form.crew }?.text("placeId").orEmpty()
        return withWayFrom(form, way.copy(on = true), base, "")
    }
}

private fun number(value: String): Double? = value.trim().replace(',', '.').toDoubleOrNull()
private fun wholeOf(value: String): Int? = number(value)?.let { Math.round(it).toInt() }
private fun nullable(value: Any?): Any = value ?: JSONObject.NULL
private fun named(value: String): Any = value.trim().ifEmpty { null } ?: JSONObject.NULL

private fun travelBody(way: PlanTravel): Any = if (!way.on) JSONObject.NULL else JSONObject()
    .put("minutes", wholeOf(way.minutes) ?: 0).put("fromPlaceId", named(way.place))
    .put("fromLocation", if (way.place.isEmpty()) named(way.location) else JSONObject.NULL)
    .put("driverUserId", named(way.driver)).put("distanceKm", nullable(number(way.km)))

private fun repeatBody(repeat: PlanRepeat): Any = when (repeat.every) {
    "never" -> JSONObject.NULL
    "rota" -> JSONObject().put("every", "rota").put("on", wholeOf(repeat.on) ?: 0).put("off", wholeOf(repeat.off) ?: 0)
        .put("until", repeat.until)
    else -> JSONObject().put("every", repeat.every).put("interval", wholeOf(repeat.interval) ?: 1).put("until", repeat.until)
        .also { if (repeat.every == "week") it.put("days", JSONArray(weekdays.filter(repeat.days::contains))) }
}

/** What has to be put right before it can be saved, as the word the page has for it. */
internal fun planProblem(form: PlanForm, personal: Boolean): String? {
    val fields = PlanFields(form.kind, personal)
    val bounds = form.bounds
    val repeat = form.repeat
    val until = planDay(repeat.until)
    val first = startOfPlanDay(form.start)
    val soundRepeat = when (repeat.every) {
        "never" -> true
        "rota" -> wholeOf(repeat.on) in 1..31 && wholeOf(repeat.off) in 1..31
        "week" -> wholeOf(repeat.interval) in 1..12 && repeat.days.isNotEmpty()
        "day" -> wholeOf(repeat.interval) in 1..30
        else -> wholeOf(repeat.interval) in 1..12
    } && (repeat.every == "never" || until > first && until <= first.plusPlanDays(366))
    val ways = if (fields.travel) listOf(form.there, form.back).filter { it.on } else emptyList()
    val numbers = listOf(form.headcount to fields.headcount, form.breakMinutes to fields.headcount, form.km to fields.from)
    return when {
        form.title.isBlank() -> "title"
        bounds.end <= bounds.start -> "time"
        !soundRepeat -> "repeat"
        ways.any { wholeOf(it.minutes) !in 1..1440 } -> "travel"
        numbers.any { (text, asked) -> asked && text.isNotBlank() && number(text) == null } -> "other"
        else -> null
    }
}

/** Everything the form says, as a new event. */
internal fun planBody(form: PlanForm, personal: Boolean, draft: Boolean): JSONObject {
    val fields = PlanFields(form.kind, personal)
    val bounds = form.bounds
    val body = JSONObject().put("kind", form.kind).put("title", form.title.trim())
        .put("start", wireTime(bounds.start)).put("end", wireTime(bounds.end)).put("allDay", form.allDay)
        .put("location", if (form.place.isEmpty()) form.location.trim() else "").put("placeId", named(form.place))
        .put("notes", form.notes.trim()).put("away", fields.away && form.away)
        .put("everyone", fields.people && form.everyone)
        .put("attendees", JSONArray(if (fields.people && !form.everyone) form.attendees else emptyList<String>()))
        .put("crewId", if (fields.crew) named(form.crew) else JSONObject.NULL)
        .put("leadUserId", if (fields.lead != null) named(form.lead) else JSONObject.NULL)
        .put("headcount", nullable(if (fields.headcount) wholeOf(form.headcount) else null))
        .put("breakMinutes", nullable(if (fields.headcount) wholeOf(form.breakMinutes) else null))
        .put("projectId", named(form.project)).put("taskId", nullable(form.ticket?.id)).put("client", nullable(form.customer?.json))
        .put("fromPlaceId", if (fields.from) named(form.fromPlace) else JSONObject.NULL)
        .put("fromLocation", if (fields.from && form.fromPlace.isEmpty()) named(form.fromLocation) else JSONObject.NULL)
        .put("distanceKm", nullable(if (fields.from) number(form.km) else null))
        .put("bookableIds", JSONArray(if (fields.bookables) form.bookables else emptyList<String>()))
        .put("repeat", repeatBody(form.repeat))
    if (fields.travel) body.put("travel", JSONObject().put("there", travelBody(form.there)).put("back", travelBody(form.back)))
    if (draft && !personal) body.put("draft", true)
    return body
}

/** How many days of the plan are ever read at once (`TEAM_CALENDAR_MAX_RANGE_DAYS`). */
private const val MOST_DAYS = 42
private val triedKeys = listOf("kind", "start", "end", "allDay", "everyone", "attendees", "placeId", "bookableIds")

/** The work as it stands, for what it would run into; null while there is nothing to ask about. */
internal fun planTrying(form: PlanForm, eventId: String?, personal: Boolean): JSONObject? {
    val bounds = form.bounds
    if (personal || form.kind != "shift" && form.kind != "journey" || bounds.end <= bounds.start ||
        bounds.end > bounds.start.plusPlanDays(MOST_DAYS)) return null
    val body = planBody(form, personal, false)
    return JSONObject().apply {
        triedKeys.forEach { put(it, body.get(it)) }
        if (eventId != null) put("eventId", eventId)
    }
}

/** Only what differs from the event as it was opened, so two people changing different things both keep theirs. */
internal fun planPatch(before: PlanForm, form: PlanForm, personal: Boolean, scope: String, publish: Boolean): JSONObject {
    val next = planBody(form, personal, false)
    val old = planBody(before, personal, false)
    val patch = JSONObject()
    for (key in next.keys()) if (next.get(key).toString() != old.opt(key)?.toString()) patch.put(key, next.get(key))
    // A start and an end go together: one of them alone would move or stretch the event.
    if (patch.has("start") || patch.has("end")) patch.put("start", next.get("start")).put("end", next.get("end"))
    if (form.calendar != before.calendar) patch.put("calendarId", form.calendar)
    if (publish) patch.put("draft", false)
    if (patch.length() == 0) return patch
    return patch.put("scope", scope)
}

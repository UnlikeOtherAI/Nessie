package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

/** One thing an event says: what it is above what it says, opening what it names. */
@Composable
private fun Fact(label: String, value: String, icon: NessieIconName, note: String? = null, open: (() -> Unit)? = null) {
    NessieListRow(value, meta = label, subtitle = note?.ifBlank { null }, subtitleLines = 6, titleLines = 4,
        leading = NessieRowLeading.Icon(icon), accessory = open?.let { NessieRowAccessory.Chevron },
        accessibilityLabel = listOfNotNull(label, value, note?.ifBlank { null }).joinToString(", "), onClick = open)
}

/**
 * Everything one event says, each part opening the thing it names: the place,
 * the crew, the project, the ticket, the customer, the van, the way there.
 */
@Composable
internal fun CalendarEventFacts(session: PageSession, clock: PlanClock, detail: JSONObject) {
    val event = detail.obj("event")
    val span = calendarEventInterval(event) ?: return
    val people = detail.rows("people")
    fun person(user: String) = session.planName(people.firstOrNull { it.text("userId") == user })
    val kind = event.text("kind")
    val work = kind == "shift" || kind == "journey"
    val day = planDayKey(span.start)

    NessieSection {
        val minutes = ((span.end.time - span.start.time) / 60_000).toInt()
        Fact(session.plan("field.when"), clock.whole(span.start, span.end, event.optBoolean("allDay")), NessieIconName.Clock,
            if (event.optBoolean("allDay")) null else listOfNotNull(clock.duration(minutes),
                event.optInt("breakMinutes").takeIf { it > 0 }?.let { session.plan("break", "time" to clock.duration(it)) }).joinToString(" · ")) {
            session.open(clientsQuery("/calendar", mapOf("tab" to if (work) "shifts" else "mine", "view" to "day", "day" to day)))
        }
        detail.optJSONObject("shift")?.let { shift ->
            Fact(session.plan("field.shift"), shift.text("title"), NessieIconName.Briefcase) { session.open(calendarEventAddress(shift.id)) }
        }
        PlaceFact(session, session.plan("field.from"), event.optJSONObject("fromPlace"), event.text("fromLocation"), null)
        PlaceFact(session, session.plan(if (kind == "journey") "field.to" else "field.place"), event.optJSONObject("place"),
            event.text("location"), detail.rows("places").firstOrNull { it.id == event.optJSONObject("place")?.id }?.text("notes"))
        if (!event.isNull("distanceKm")) Fact(session.plan("field.distance"),
            session.plan("travel.km", "km" to event.opt("distanceKm")), NessieIconName.ArrowRightLeft)
    }
    EventPeople(session, clock, detail, day, ::person)
    val crew = event.optJSONObject("crew")
    val project = event.optJSONObject("project")
    val ticket = event.optJSONObject("task")
    val customer = PlanCustomer.of(event.optJSONObject("client"))
    if (crew != null || project != null || ticket != null || customer != null) NessieSection {
        crew?.let { Fact(session.plan("field.crew"), it.text("name"), NessieIconName.Users) { session.open("/calendar/crews/${segment(it.id)}") } }
        project?.let { Fact(session.plan("field.project"), it.text("name"), NessieIconName.Folder) { session.open("/projects/${segment(it.id)}") } }
        ticket?.let { row ->
            val address = planTicketAddress(row.id, row.text("projectId"))
            Fact(session.plan("field.ticket"), row.text("title"), NessieIconName.Ticket,
                session.plan("ticket.done").takeIf { row.optBoolean("done") }, address?.let { { session.open(it) } })
        }
        customer?.let { reference ->
            Fact(session.plan("field.customer"), rememberCustomerName(session, reference).orEmpty(), NessieIconName.Contacts) {
                session.open(reference.address)
            }
        }
    }
    val bookables = detail.rows("bookables")
    if (bookables.isNotEmpty()) NessieSection(title = session.plan("field.bookables")) {
        bookables.forEach { row ->
            NessieListRow(row.text("name"), subtitle = row.text("detail").ifBlank { null },
                leading = NessieRowLeading.Icon(NessieIconName.Tools), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/calendar/bookables/${segment(row.id)}") })
        }
    }
    val journeys = detail.rows("journeys")
    if (journeys.isNotEmpty()) NessieSection(title = session.plan("extra.travel")) {
        journeys.forEach { JourneyRow(session, clock, it, ::person) }
    }
    if (event.text("notes").isNotBlank()) NessieSection(title = session.plan("field.notes")) { CardText(event.text("notes")) }
    detail.optJSONObject("series")?.let { series ->
        NessieSection(title = session.plan("repeat.label")) {
            PageNote(session.plan("repeat.position", "position" to series.optInt("position"), "count" to series.optInt("count"),
                "day" to calendarWireDate(series.text("lastStart"))?.let(clock::day).orEmpty()))
            listOf("previous", "next").forEach { step ->
                val id = series.text("${step}Id")
                if (id.isNotEmpty()) NessieListRow(session.plan("repeat.$step"), accessory = NessieRowAccessory.Chevron,
                    leading = NessieRowLeading.Icon(if (step == "next") NessieIconName.ArrowRight else NessieIconName.ArrowLeft),
                    onClick = { session.open(calendarEventAddress(id)) })
            }
        }
    }
    val calendar = detail.obj("calendar")
    NessieSection {
        Fact(session.plan("field.calendar"), if (calendar.optBoolean("readable")) session.planCalendarName(calendar)
            else session.plan("calendar.notYours"), NessieIconName.Calendar)
        fun stamp(key: String) = calendarWireDate(detail.text(key))?.let(clock::stamp).orEmpty()
        Fact(session.plan("history.label"), session.plan("history.created", "name" to person(detail.text("createdByUserId")), "when" to stamp("createdAt")),
            NessieIconName.History, listOfNotNull(
                detail.text("updatedByUserId").ifEmpty { null }?.let {
                    session.plan("history.changed", "name" to person(it), "when" to stamp("updatedAt"))
                },
                stamp("publishedAt").takeIf { it.isNotEmpty() && kind != "block" }?.let { session.plan("history.published", "when" to it) },
            ).joinToString("\n"))
    }
}

/** A place the team keeps opens its page; words for anywhere else are read, and a link opens. Both lead to the maps. */
@Composable
private fun PlaceFact(session: PageSession, label: String, place: JSONObject?, words: String, notes: String?) {
    val urls = LocalUriHandler.current
    when {
        place != null -> {
            Fact(label, place.text("name"), NessieIconName.Pin, listOfNotNull(place.text("address"), notes).filter(String::isNotBlank)
                .joinToString("\n")) { session.open("/calendar/places/${segment(place.id)}") }
            DirectionsRow(session, place.text("address").ifBlank { place.text("name") })
        }
        words.isBlank() -> Unit
        // A video call's link is a place too.
        words.startsWith("https://", true) || words.startsWith("http://", true) ->
            Fact(label, words, NessieIconName.Link) { urls.openUri(words) }
        else -> {
            Fact(label, words, NessieIconName.Pin)
            DirectionsRow(session, words)
        }
    }
}

/** Who is on it, where each of them stands with it, and how many more it needs. */
@Composable
private fun EventPeople(session: PageSession, clock: PlanClock, detail: JSONObject, day: String, name: (String) -> String) {
    val event = detail.obj("event")
    val missing = openPlaces(event)
    val named = peopleOn(event)
    if (!event.optBoolean("everyone") && named.isEmpty() && missing == 0) return
    NessieSection(title = session.plan("field.people")) {
        if (event.optBoolean("everyone")) NessieListRow(session.plan("everyone"), leading = NessieRowLeading.Icon(NessieIconName.Users))
        else named.forEach { user ->
            val answer = event.rows("answers").firstOrNull { it.text("userId") == user }
            val standing = planStanding(event, user)
            fun at(key: String, word: String) = answer?.text(key)?.let(::calendarWireDate)?.let { session.plan(word, "time" to clock.time(it)) }
            NessieListRow(name(user), subtitle = listOfNotNull(
                if (standing != null) session.plan("standing.$standing")
                    else session.plan("standing.none").takeIf { event.text("kind") == "shift" && !event.optBoolean("draft") },
                at("startedAt", "standing.from"), at("finishedAt", "standing.until"), answer?.text("note")?.ifBlank { null },
            ).joinToString(" · ").ifEmpty { null }, subtitleLines = 4, leading = NessieRowLeading.Avatar(name(user)),
                accessory = if (event.text("leadUserId") == user)
                    NessieRowAccessory.Value(session.plan(if (event.text("kind") == "journey") "drives" else "leads"))
                    else NessieRowAccessory.Chevron,
                onClick = { session.open(clientsQuery("/calendar", mapOf("tab" to "team", "view" to "week", "day" to day, "people" to user))) })
        }
        if (missing > 0) NessieListRow(session.planCount("mark.open", missing),
            leading = NessieRowLeading.Icon(NessieIconName.PersonAdd, NessieTone.Warning))
    }
}

@Composable
private fun JourneyRow(session: PageSession, clock: PlanClock, journey: JSONObject, name: (String) -> String) {
    val span = calendarEventInterval(journey) ?: return
    val from = journey.optJSONObject("fromPlace")?.text("name") ?: journey.text("fromLocation")
    val to = planPlace(journey)
    NessieListRow("${session.plan(if (journey.text("leg") == "back") "travel.back" else "travel.there")}, ${clock.hours(span.start, span.end)}",
        subtitle = listOfNotNull(
            if (from.isNotBlank() && to.isNotBlank()) session.plan("travel.way", "from" to from, "to" to to) else to.ifBlank { from },
            clock.duration(((span.end.time - span.start.time) / 60_000).toInt()),
            if (journey.isNull("distanceKm")) null else session.plan("travel.km", "km" to journey.opt("distanceKm")),
            journey.text("leadUserId").ifEmpty { null }?.let { session.plan("travel.drives", "name" to name(it)) },
        ).filter(String::isNotBlank).joinToString(" · "), subtitleLines = 3,
        leading = NessieRowLeading.Icon(NessieIconName.ArrowRightLeft, NessieTone.Accent), accessory = NessieRowAccessory.Chevron,
        onClick = { session.open(calendarEventAddress(journey.id)) })
}

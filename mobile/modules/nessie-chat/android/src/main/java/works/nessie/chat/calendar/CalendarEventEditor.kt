package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Add or change anything on a calendar kept in Nessie: what it is, when,
 * where and who, then whatever else it needs. [start] is a new event as it
 * was asked for; [detail] is the one being changed.
 */
@Composable
internal fun CalendarEventEditor(
    session: PageSession, start: PlanForm?, detail: JSONObject?, close: () -> Unit, saved: (String) -> Unit,
) {
    val actions = rememberActions()
    val before = remember { start ?: detail?.let(::planFormOf) } ?: return
    var form by remember { mutableStateOf(before) }
    var scope by remember { mutableStateOf("one") }
    var keepPlace by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    // The people, crews, places and vehicles to choose from do not depend on the day, so they are read once.
    val path = remember {
        val day = startOfPlanDay(before.start)
        clientsQuery(SCHEDULE, mapOf("from" to wireTime(day), "to" to wireTime(day.plusPlanDays(1))))
    }
    val read = readPage(path, actions.version) { session.get(path) }
    val plan = remember(read.value) { read.value?.let(::PlanAround) }
    val event = detail?.obj("event")
    val personal = plan?.personal(form) ?: (form.calendar == "mine")
    val fields = PlanFields(form.kind, personal, event?.takeIf { it.text("shiftId").isNotEmpty() }?.text("leg"))
    val canPlan = plan?.schedule?.optBoolean("canPlan") == true
    val mayDraft = !personal && !fields.ofShift && (event == null || event.optBoolean("draft"))
    val clock = remember(session.copy) { PlanClock(session) }
    val tried = rememberTried(session, if (plan == null) null else planTrying(form, event?.id, personal), event)
    val keepsPlace = fields.editableEnd && canPlan && form.place.isEmpty() && form.location.isNotBlank()

    fun set(next: PlanForm) {
        problem = null
        form = next
    }
    fun save(draft: Boolean) {
        problem = planProblem(form, personal)
        if (problem != null) return
        actions.submit("event", session.plan("problem.failed")) {
            var ready = form
            if (keepPlace && keepsPlace) {
                val place = session.post("/api/v1/comms/calendar/places", JSONObject().put("name", form.location.trim().take(120)))
                ready = form.copy(place = place.id, location = "")
                // Kept once: a second try after a failure chooses it instead of making it again.
                form = ready
            }
            if (event == null) {
                saved(session.post("$CALENDARS/${segment(ready.calendar)}/events", planBody(ready, personal, draft)).id)
            } else {
                val patch = planPatch(before, ready, personal, scope,
                    publish = !draft && !fields.ofShift && event.optBoolean("draft"))
                if (patch.length() > 0) session.exchange("$CALENDARS/events/${segment(event.id)}", "PATCH", patch)
                saved(event.id)
            }
        }
    }

    val save = when {
        mayDraft -> "save.publish"
        event != null -> "save.save"
        else -> "save.add"
    }
    NessieSheet(session.plan("${if (event == null) "new" else "edit"}.${form.kind}"), true, { if (actions.busy == null) close() },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(session.plan(save), plan != null && actions.busy == null, actions.busy == "event") { save(false) }) {
        if (plan == null) {
            if (read.failed) NessieErrorState(session.plan("error"), onRetry = actions::refresh)
            else NessieSpinner(label = session.plan("loading"))
            return@NessieSheet
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        problem?.let { NessieErrorState(session.plan("problem.$it"), layout = NessieStateLayout.Inline) }
        // Chips, for four names do not fit beside each other on a phone in every language.
        if (event == null) {
            val kinds = listOf("event", "shift", "journey", "block").filter { it != "shift" || canPlan || form.kind == "shift" }
            NessieChipStrip {
                kinds.forEach { NessieChip(session.plan("kind.$it"), isSelected = it == form.kind, onClick = { set(plan.withKind(form, it)) }) }
            }
        }
        EventBasics(session, form, plan, fields, ::set)
        if (keepsPlace) NessieSwitchRow(session.plan("place.keep"), keepPlace, { keepPlace = it })
        if (fields.people || fields.ofShift && form.attendees.isNotEmpty()) EventNamed(session, form, plan, fields, ::set)
        // Beside who and when, which is what puts it right.
        if (tried.checks.isNotEmpty()) NessieSection(title = session.plan("check.label")) {
            PlanChecks(session, clock, tried.checks, tried.events, plan.people, plan.bookables, opens = null)
        }
        if (fields.headcount) EventNumbers(session, form, ::set)
        if (!fields.ofShift) EventExtras(session, form, plan, fields, ::set)
        val calendars = plan.calendars.filter { it.optBoolean("canChange") }.map { NessieOption(it.id, session.planCalendarName(it)) } +
            listOfNotNull(NessieOption("mine", session.plan("calendar.mine")).takeIf { plan.own == null },
                NessieOption("schedule", session.plan("calendar.schedule")).takeIf { canPlan && plan.shifts == "schedule" })
        if (!fields.ofShift && calendars.size > 1) {
            PlanChoice(session.plan("field.calendar"), form.calendar, calendars, icon = NessieIconName.Calendar) {
                set(plan.withCalendar(form, it))
            }
            if (personal) PageNote(session.plan("calendar.mineHelp"))
        }
        if (event?.text("seriesId")?.isNotEmpty() == true) NessieSection(title = session.plan("scope.ask")) {
            planScopes.forEach { NessieChoiceRow(session.plan("scope.$it"), it == scope, { scope = it }) }
        }
        if (mayDraft) PageButton(session.plan("save.draft"), actions.busy == null) { save(true) }
    }
}

/** What it is called, when it is and where. */
@Composable
private fun EventBasics(
    session: PageSession, form: PlanForm, plan: PlanAround, fields: PlanFields, set: (PlanForm) -> Unit,
) {
    val title = session.plan("field.title")
    if (!fields.ofShift) NessiePageMargin {
        NessieFormField(title, isRequired = true) {
            NessieTextField(form.title, { set(form.copy(title = it)) }, session.plan("example.${form.kind}"), maxLength = 500)
        }
    }
    val mode = if (form.allDay) NessieDateMode.Date else NessieDateMode.DateTime
    NessiePageMargin {
        if (fields.editableStart) LocalDateTimeRow(session.copy, session.plan("field.start"), form.start, {
            set(if (fields.editableEnd) form.withStart(it) else form.copy(start = it))
        }, mode = mode)
        if (fields.editableEnd) LocalDateTimeRow(session.copy, session.plan("field.end"), form.end,
            { set(form.copy(end = it)) }, mode = mode)
    }
    if (!fields.ofShift) NessieSwitchRow(session.plan("allDay"), form.allDay, { set(form.copy(allDay = it)) })
    if (fields.from && fields.editableStart) PlanPlace(session, session.plan("field.from"), plan,
        form.fromPlace, form.fromLocation) { place, words ->
        set(form.copy(fromPlace = place, fromLocation = words))
    }
    if (fields.editableEnd) PlanPlace(session, session.plan(if (fields.from) "field.to" else "field.place"), plan,
        form.place, form.location) { place, words ->
        set(form.copy(place = place, location = words))
    }
    if (fields.from) PlanNumber(session.plan("field.distance"), form.km) { set(form.copy(km = it)) }
}

/** A place the team keeps, or words for anywhere else. */
@Composable
internal fun PlanPlace(
    session: PageSession, label: String, plan: PlanAround, place: String, location: String, set: (String, String) -> Unit,
) {
    if (plan.places.isNotEmpty()) PlanChoice(label, place, plan.places.planOptions("address", NessieIconName.Pin),
        session.plan("place.elsewhere"), NessieIconName.Pin) { set(it, if (it.isEmpty()) location else "") }
    if (place.isEmpty()) NessiePageMargin {
        NessieFormField(label) { NessieTextField(location, { set("", it) }, session.plan("place.write"), maxLength = 500) }
    }
}

/** Who it is for: a crew, named people, or everyone; who leads, and how many it needs. */
@Composable
private fun EventNamed(session: PageSession, form: PlanForm, plan: PlanAround, fields: PlanFields, set: (PlanForm) -> Unit) {
    NessieSection(title = session.plan("field.people")) {
        if (fields.crew && plan.crews.isNotEmpty()) PlanChoice(session.plan("field.crew"), form.crew, plan.crews.planOptions(),
            session.plan("none"), NessieIconName.Users) { set(plan.withCrew(form, it)) }
        if (form.kind == "event") NessieSwitchRow(session.plan("field.everyone"), form.everyone, { set(form.copy(everyone = it)) })
        if (fields.people && !form.everyone) PlanChoices(session.plan("field.who"), form.attendees, session.planPeople(plan.people),
            session.plan("field.addPerson"), NessieIconName.Person) { chosen ->
            set(form.copy(attendees = chosen, lead = form.lead.takeIf { it in chosen }.orEmpty()))
        }
        val named = if (form.everyone) plan.people else plan.people.filter { it.text("userId") in form.attendees }
        if (fields.lead != null && named.isNotEmpty()) PlanChoice(session.plan(fields.lead), form.lead, session.planPeople(named),
            session.plan("none"), NessieIconName.Flag) { set(form.copy(lead = it)) }
        if (fields.away) NessieSwitchRow(session.plan("field.away"), form.away, { set(form.copy(away = it)) })
    }
}

@Composable
private fun EventNumbers(session: PageSession, form: PlanForm, set: (PlanForm) -> Unit) {
    PlanNumber(session.plan("field.headcount"), form.headcount, session.plan("field.headcountHelp")) { set(form.copy(headcount = it)) }
    PlanNumber(session.plan("field.break"), form.breakMinutes) { set(form.copy(breakMinutes = it)) }
}

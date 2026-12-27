package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val setUpParts = listOf("own", "calendars", "crews", "places", "bookables")

/** A failed read or an unconfirmed empty cache cannot establish that there are no accounts. */
internal fun setupCalendarAccounts(directory: Read<JSONObject>): List<JSONObject>? {
    val data = directory.value ?: return null
    if (directory.failed || data.optJSONArray("accounts") == null) return null
    return data.rows("accounts").takeUnless { directory.loading && it.isEmpty() }
}

/** Named only by the availability grid, which was the whole page before it had parts. */
private val teamOnly = listOf("people", "calendar", "account", "length", "schedule", "guest")

/** The part an address opens. One written before the parts existed names what only the team's grid has. */
internal fun calendarTabOf(query: Map<String, String?>): String =
    query["tab"].takeIf { it in listOf("mine", "team", "shifts", "setup") }
        ?: if (teamOnly.any(query::containsKey)) "team" else "mine"

/** Every page of the calendar: its four parts, and the event, crew, place or vehicle an address names. */
@Composable
internal fun CalendarSection(session: PageSession) {
    val parts = session.uri.pathSegments
    val id = parts.getOrNull(2)
    when {
        id != null && parts[1] == "events" -> CalendarEventPage(session, id)
        id != null -> CalendarResourcePage(session, parts[1], id)
        else -> when (calendarTabOf(session.clientsQueryValues())) {
            "team" -> CalendarPage(session)
            "shifts" -> CalendarShiftsPage(session)
            "setup" -> CalendarSetUpPage(session)
            else -> CalendarMinePage(session)
        }
    }
}

/**
 * Set up: what the other three parts are made of. The reader's own calendar,
 * hours and days off; the calendars kept in Nessie and who changes them; and
 * the crews, places and vehicles shifts are planned with.
 */
@Composable
private fun CalendarSetUpPage(session: PageSession) {
    val actions = rememberActions()
    val part = session.clientsQueryValues()["part"].takeIf { it in setUpParts } ?: "own"
    val read = readPlanSetup(session, actions.version)
    val directory = readPage(CALENDARS, actions.version) { session.get(CALENDARS) }
    val weekPath = remember {
        val day = startOfPlanDay(java.util.Date())
        clientsQuery(TEAM_WEEK, mapOf("from" to wireTime(day), "to" to wireTime(day.plusPlanDays(1)), "people" to session.route.user))
    }
    val week = readPage(weekPath, actions.version) { session.get(weekPath) }
    val hoursPath = calendarSettingsPath(WORKING_HOURS, TIME_ZONE)
    val hours = readPage(hoursPath, actions.version) { session.get(hoursPath) }
    val hoursSetForYou = rememberFirstHours(session, hours, actions)
    var adding by remember { mutableStateOf(false) }
    KeepPlanFresh(session, "setup", read, actions, adding)
    val plan = remember(read.value) { read.value?.let(::PlanAround) }
    val things = part.takeIf { it in listOf("crews", "places", "bookables") }
    val canPlan = plan?.schedule?.optBoolean("canPlan") == true

    ClientsNativeScreen(session, session.cal("title"), actions, read, session.plan("error"),
        barActions = if (things == null || !canPlan) emptyList() else listOf(
            NessieBarAction(NessieIconName.Plus, session.plan("resource.new.$things")) { adding = true })) {
        CalendarTabs(session, "setup")
        NessieChipStrip {
            setUpParts.forEach { name ->
                NessieChip(session.plan("setup.$name"), isSelected = name == part,
                    count = plan?.schedule?.optJSONArray(name)?.length()?.takeIf { it > 0 && name != "calendars" },
                    onClick = { session.open(clientsQuery("/calendar", mapOf("tab" to "setup", "part" to name))) })
            }
        }
        if (plan == null) return@ClientsNativeScreen
        val accounts = setupCalendarAccounts(directory)
        if (things == null && accounts == null) {
            if (!directory.loading) {
                NessieErrorState(session.cal("nessie.accountsFailed"), layout = NessieStateLayout.Inline,
                    onRetry = actions::refresh)
            } else NessieSpinner(label = session.cal("nessie.accountsLoading"))
        }
        when {
            things != null -> {
                PlanThings(session, plan, things, canPlan) { adding = true }
                if (adding) NewThing(session, things, actions) { adding = false }
            }
            part == "calendars" -> {
                CalendarManagement(session, plan.calendars, accounts?.isEmpty() == true, actions) {
                    session.open(clientsQuery("/calendar", mapOf("tab" to "team", "view" to "week", "calendar" to it)))
                }
                CalendarPlanners(session, plan, actions::refresh)
            }
            else -> {
                val connections = week.value?.rows("people")?.firstOrNull { it.optBoolean("self") }?.rows("connections").orEmpty()
                if (accounts != null) {
                    val rows = accounts.map { account -> connections.firstOrNull { it.id == account.id } ?: account }
                    CalendarConnections(session, rows, actions) {
                        session.open(clientsQuery("/calendar",
                            mapOf("tab" to "team", "view" to "week", "account" to it, "people" to session.route.user)))
                    }
                }
                PageButton(session.cal("schedule.openAccounts")) { session.open("/settings/accounts?tab=mail") }
                CalendarAvailability(session, actions, hoursSetForYou)
            }
        }
    }
}

/** The team's crews, places, or vehicles and rooms, each opening its page. */
@Composable
private fun PlanThings(session: PageSession, plan: PlanAround, kind: String, canPlan: Boolean, add: () -> Unit) {
    val rows = plan.schedule.rows(kind)
    if (rows.isEmpty()) {
        NessieEmptyState(session.plan("resource.none.$kind"), message = session.plan("resource.noneHelp.$kind"),
            icon = thingIcon(kind)) {
            if (canPlan) NessieButton(session.plan("resource.new.$kind"), add, variant = NessieButtonVariant.Primary)
        }
        return
    }
    NessieSection {
        rows.forEach { row ->
            val about = when (kind) {
                "crews" -> listOf(row.cardStrings("members").joinToString(", ") { user ->
                    session.planName(plan.people.firstOrNull { it.text("userId") == user })
                }, plan.places.firstOrNull { it.id == row.text("placeId") }?.text("name").orEmpty())
                "places" -> listOf(row.text("address"))
                else -> listOf(session.plan("bookable.one.${row.text("kind")}"), row.text("detail"))
            }.filter(String::isNotBlank).joinToString(" · ")
            NessieListRow(row.text("name"), subtitle = about.ifEmpty { null }, leading = NessieRowLeading.Icon(thingIcon(kind)),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open("/calendar/$kind/${segment(row.id)}") })
        }
    }
}

private fun thingIcon(kind: String) = when (kind) {
    "crews" -> NessieIconName.Users
    "places" -> NessieIconName.Pin
    else -> NessieIconName.Tools
}

/** Names a new crew, place or van; the rest of it is filled in on its own page, which opens next. */
@Composable
private fun NewThing(session: PageSession, kind: String, actions: PageActions, close: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var what by remember { mutableStateOf("vehicle") }
    NessieSheet(session.plan("resource.new.$kind"), true, close,
        confirm = NessieSheetAction(session.plan("resource.add.$kind"), name.isNotBlank() && actions.busy == null, actions.busy == "add") {
            actions.submit("add", session.plan("problem.failed")) {
                val body = JSONObject().put("name", name.trim())
                if (kind == "places") body.put("address", address.trim())
                if (kind == "bookables") body.put("kind", what)
                val made = session.post("$PLAN_THINGS/$kind", body)
                close()
                actions.refresh()
                session.open("/calendar/$kind/${segment(made.id)}")
            }
        }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (kind == "bookables") NessiePageMargin {
            NessieSegmentedControl(session.plan("bookable.what"), what, { what = it },
                bookableKinds.map { NessieOption(it, session.plan("bookable.one.$it")) })
        }
        NessiePageMargin {
            NessieFormField(session.plan("resource.name"), isRequired = true) {
                NessieTextField(name, { name = it }, session.plan("resource.example.$kind"), maxLength = 120)
            }
        }
        if (kind == "places") NessiePageMargin {
            NessieFormField(session.plan("place.address")) {
                NessieTextField(address, { address = it }, session.plan("place.address"), maxLength = 500)
            }
        }
    }
}

/** Who may change each of the team's calendars. Everybody may, until somebody narrows it. */
@Composable
private fun CalendarPlanners(session: PageSession, plan: PlanAround, saved: () -> Unit) {
    val actions = rememberActions()
    val team = plan.calendars.filter { it.text("kind") == "team" && it.optBoolean("canChange") }
    if (team.isEmpty()) return
    fun save(calendar: JSONObject, only: Boolean, users: List<String>) =
        actions.submit("planners", session.plan("problem.failed")) {
            session.exchange("$CALENDARS/${segment(calendar.id)}", "PATCH",
                JSONObject().put("planners", JSONObject().put("only", only).put("userIds", JSONArray(users))))
            saved()
        }
    NessieSection(title = session.plan("planners.title"), footer = session.plan("planners.help")) {
        team.forEach { calendar ->
            val planners = calendar.obj("planners")
            val only = planners.optBoolean("only")
            val users = planners.cardStrings("userIds")
            val name = session.planCalendarName(calendar)
            PlanChoice(name, if (only) "only" else "all",
                listOf("all", "only").map { NessieOption(it, session.plan("planners.$it")) }, icon = NessieIconName.Calendar,
                enabled = actions.busy == null) { save(calendar, it == "only", users) }
            // A calendar always keeps somebody who can change it.
            if (only) PlanChoices(session.plan("planners.who", "name" to name), users, session.planPeople(plan.people),
                session.plan("none"), NessieIconName.Person, actions.busy == null) { if (it.isNotEmpty()) save(calendar, true, it) }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

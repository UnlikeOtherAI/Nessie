package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The plan of today, for what it is made of: people, crews, places, vehicles, and whether the reader plans. */
@Composable
internal fun readPlanSetup(session: PageSession, version: Int): Read<JSONObject> {
    val path = remember(planDayKey(java.util.Date())) {
        val day = startOfPlanDay(java.util.Date())
        clientsQuery(SCHEDULE, mapOf("from" to wireTime(day), "to" to wireTime(day.plusPlanDays(1))))
    }
    return readPage(path, version) { session.get(path) }
}

/**
 * What is planned for one thing, on that thing's own page: a project, a
 * ticket, a customer, a crew, a place or a van. What is ahead first, what is
 * over one press away, and a new one that already knows what it is for.
 * Nothing for a person whose team does not open the calendar to them.
 *
 * [key] and [value] are the thing as the server asks for it, [start] what an
 * event planned from here already knows. [own] lets somebody who does not
 * plan the team's shifts set aside time of their own for it. [open] is for a
 * sheet, which has to close before another screen opens.
 */
@Composable
internal fun PlannedEvents(
    session: PageSession, key: String, value: String, version: Int = 0, own: Boolean = false,
    open: (String) -> Unit = session::open, start: (PlanForm, PlanAround) -> PlanForm,
) {
    val actions = rememberActions()
    val clock = remember(session.copy) { PlanClock(session) }
    val now = rememberPlanNow()
    var past by remember(value) { mutableStateOf(false) }
    val path = clientsQuery(LINKED, mapOf(key to value, "when" to if (past) "past" else "ahead", "limit" to "10"))
    val read = readPage(path, actions.version + version) { session.get(path) }
    val setup = readPlanSetup(session, actions.version + version)
    var starting by remember(value) { mutableStateOf<PlanForm?>(null) }
    var further by remember(path, read.value) { mutableStateOf(emptyList<JSONObject>()) }
    var cursor by remember(path, read.value) { mutableStateOf(read.value?.text("nextCursor").orEmpty()) }
    if (read.denied || setup.denied) return
    starting?.let { form ->
        CalendarEventEditor(session, form, null, { starting = null }) {
            starting = null
            actions.refresh()
        }
    }
    val plan = setup.value?.let(::PlanAround)
    val canPlan = plan?.schedule?.optBoolean("canPlan") == true
    val kind = if (canPlan) "shift" else if (own && plan != null) "block" else null
    NessieSection(title = session.plan("planned.title")) {
        NessiePageMargin {
            NessieSegmentedControl(session.plan("planned.when"), past, { past = it },
                listOf(NessieOption(false, session.plan("planned.ahead")), NessieOption(true, session.plan("planned.past"))))
        }
        val pages = listOfNotNull(read.value) + further
        val people = pages.flatMap { it.rows("people") }.distinctBy { it.text("userId") }
        val entries = pages.flatMap { it.rows("events") }.mapNotNull { planEntry(it, session.route.user, now) }
        when {
            read.failed && read.value == null ->
                NessieErrorState(session.plan("error"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            read.value == null -> NessieSpinner(label = session.plan("loading"))
            entries.isEmpty() -> PageNote(session.plan(if (past) "planned.none.past" else "planned.none.ahead"))
        }
        entries.forEach { entry -> PlanRow(session, clock, entry, null, people) { it.address?.let(open) } }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (cursor.isNotEmpty()) PageButton(session.plan("planned.more"), actions.busy == null) {
            actions.submit("more", session.plan("error")) {
                val page = session.get(clientsQuery(path, mapOf("cursor" to cursor)))
                further = further + page
                cursor = page.text("nextCursor")
            }
        }
        if (kind != null && plan != null) PageButton(session.plan(if (kind == "shift") "new.shift" else "plan.plan")) {
            val span = nextPlanSpan(kind, now)
            starting = start(PlanForm(kind, if (kind == "shift") plan.shifts else "mine", span.start, span.end), plan)
        }
    }
}

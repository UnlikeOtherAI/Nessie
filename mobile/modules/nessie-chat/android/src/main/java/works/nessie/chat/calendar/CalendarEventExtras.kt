package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.text.DateFormatSymbols
import works.nessie.ui.*

/** What an event may also have. Each is offered by name and opens when it is wanted, or when the event has it already. */
@Composable
internal fun EventExtras(session: PageSession, form: PlanForm, plan: PlanAround, fields: PlanFields, set: (PlanForm) -> Unit) {
    if (fields.links) Extra(session, "links", form.project.isNotEmpty() || form.ticket != null || form.customer != null) {
        EventLinks(session, form, set)
    }
    if (fields.bookables && plan.bookables.isNotEmpty()) PlanChoices(session.plan("field.bookables"), form.bookables,
        plan.bookables.planOptions("detail", NessieIconName.Tools), session.plan("bookable.add"), NessieIconName.Tools) {
        set(form.copy(bookables = it))
    }
    if (fields.travel) Extra(session, "travel", form.there.on || form.back.on) {
        TravelWay(session, "there", form, plan, form.there, form.back) { set(form.copy(there = it)) }
        TravelWay(session, "back", form, plan, form.back, form.there) { set(form.copy(back = it)) }
    }
    if (fields.repeat) Extra(session, "repeat", form.repeat.every != "never") {
        EventRepeat(session, form.repeat) { set(form.copy(repeat = it)) }
    }
    NessiePageMargin {
        NessieFormField(session.plan("field.notes")) {
            NessieTextArea(form.notes, { set(form.copy(notes = it)) }, session.plan("field.notes"))
        }
    }
}

@Composable
private fun Extra(session: PageSession, name: String, filled: Boolean, content: @Composable () -> Unit) {
    var open by remember { mutableStateOf(filled) }
    NessieDisclosure(session.plan("extra.$name"), open, { open = it }) { content() }
}

/** What the time is for: a project, a ticket and a customer, each opening its own page from the event. */
@Composable
private fun EventLinks(session: PageSession, form: PlanForm, set: (PlanForm) -> Unit) {
    val projects = readPage("calendar-projects", 0) { session.page("/api/v1/tasks/projects").rows("data") }
    val open = projects.value.orEmpty().filter { it.isNull("archivedAt") || it.id == form.project }
    PlanChoice(session.plan("field.project"), form.project,
        open.map { NessieOption(it.id, it.text("label").ifEmpty { it.text("name") }) }, session.plan("none"), NessieIconName.Folder) {
        set(form.copy(project = it))
    }
    var finding by remember { mutableStateOf<String?>(null) }
    Linked(session, session.plan("field.ticket"), form.ticket?.title, session.plan("ticket.find"), NessieIconName.Ticket,
        { set(form.copy(ticket = null)) }) { finding = "ticket" }
    Linked(session, session.plan("field.customer"), rememberCustomerName(session, form.customer), session.plan("customer.find"),
        NessieIconName.Contacts, { set(form.copy(customer = null)) }) { finding = "customer" }
    if (finding != null) StopTyping()
    if (finding == "ticket") NessieSheet(session.plan("ticket.find"), true, { finding = null }, size = NessieSheetSize.Large) {
        TicketSearchResults(session, "", emptySet()) { ticket ->
            val title = ticket.text("title").ifEmpty { session.plan("untitled") }
            finding = null
            set(form.copy(ticket = PlanTicket(ticket.id, title), project = ticket.text("projectId").ifEmpty { form.project },
                title = form.title.ifBlank { title }))
        }
    }
    if (finding == "customer") NessieSheet(session.plan("customer.find"), true, { finding = null }, size = NessieSheetSize.Large) {
        CustomerSearch(session) {
            finding = null
            set(form.copy(customer = it))
        }
    }
}

/** What is linked, taken off in one press, or the way to find one. */
@Composable
private fun Linked(
    session: PageSession, label: String, chosen: String?, find: String, icon: NessieIconName, remove: () -> Unit, open: () -> Unit,
) {
    NessieListRow(chosen ?: find, meta = label, leading = NessieRowLeading.Icon(icon), accessory = NessieRowAccessory.Chevron, onClick = open)
    if (chosen != null) NessiePageMargin {
        NessieButton(session.plan("removeOne", "name" to chosen), remove, variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact)
    }
}

/** Finds a customer, a company or a person, by name in the team's CRM. */
@Composable
private fun CustomerSearch(session: PageSession, pick: (PlanCustomer) -> Unit) {
    var text by remember { mutableStateOf("") }
    val query = text.trim()
    var attempt by remember(query) { mutableIntStateOf(0) }
    var results by remember(query, attempt) { mutableStateOf<PlanCustomerResults?>(null) }
    LaunchedEffect(query, attempt) {
        if (query.length < 2) return@LaunchedEffect
        delay(250)
        val next = PlanCustomerResults()
        for (kind in listOf("businesses", "contacts")) {
            if (!session.active()) return@LaunchedEffect
            val path = clientsQuery("/api/v1/comms/crm-records/$kind", mapOf("query" to query, "limit" to "8"))
            try {
                next.include(if (attempt == 0) session.get(path) else withContext(PageReadMode(forceNetwork = true)) {
                    session.get(path)
                })
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                next.failed = true
            }
        }
        if (session.active()) results = next
    }
    NessiePageMargin { NessieSearchField(text, { text = it }, placeholder = session.plan("customer.find")) }
    if (query.length < 2) return
    val shown = results
    if (shown == null) {
        NessieSpinner(label = session.plan("loading"))
        return
    }
    if (shown.failed) {
        NessieErrorState(session.plan("customer.failed"), layout = NessieStateLayout.Inline, onRetry = { attempt++ })
    } else if (shown.matches.isEmpty()) {
        val label = if (shown.hasDirectory) session.plan("customer.none") else session.records("create.noCrm")
        NessieEmptyState(label, icon = NessieIconName.Search)
    }
    if (shown.matches.isNotEmpty()) NessieSection {
        shown.matches.forEach { match ->
            NessieListRow(match.name, leading = NessieRowLeading.Icon(NessieIconName.Contacts),
                onClick = { pick(match.customer) })
        }
    }
}

/** One way of the travel: a journey of its own beside the shift, which moves with it. */
@Composable
private fun TravelWay(
    session: PageSession, leg: String, form: PlanForm, plan: PlanAround, way: PlanTravel, other: PlanTravel, set: (PlanTravel) -> Unit,
) {
    NessieSwitchRow(session.plan("travel.$leg"), way.on, { set(plan.withWay(form, way, other, it)) })
    if (!way.on) return
    PlanNumber(session.plan("travel.minutes"), way.minutes) { set(way.copy(minutes = it)) }
    PlanPlace(session, session.plan(if (leg == "there") "travel.from" else "travel.to"), plan, way.place, way.location) { place, words ->
        set(plan.withWayFrom(form, way, place, words))
    }
    val people = if (form.everyone) plan.people else plan.people.filter { it.text("userId") in form.attendees }
    if (people.isNotEmpty()) PlanChoice(session.plan("field.driver"), way.driver, session.planPeople(people),
        session.plan("travel.nobody"), NessieIconName.Person) { set(way.copy(driver = it)) }
    PlanNumber(session.plan("field.distance"), way.km) { set(way.copy(km = it)) }
}

@Composable
private fun EventRepeat(session: PageSession, repeat: PlanRepeat, set: (PlanRepeat) -> Unit) {
    PlanChoice(session.plan("repeat.label"), repeat.every,
        listOf("never", "day", "week", "month", "rota").map { NessieOption(it, session.plan("repeat.every.$it")) },
        icon = NessieIconName.Refresh) { set(repeat.copy(every = it)) }
    if (repeat.every == "never") return
    if (repeat.every == "rota") {
        PlanNumber(session.plan("repeat.on"), repeat.on) { set(repeat.copy(on = it)) }
        PlanNumber(session.plan("repeat.off"), repeat.off) { set(repeat.copy(off = it)) }
    } else PlanNumber(session.plan("repeat.interval.${repeat.every}"), repeat.interval) { set(repeat.copy(interval = it)) }
    if (repeat.every == "week") {
        val names = DateFormatSymbols.getInstance(session.copy.locale).weekdays
        PlanChoices(session.plan("repeat.days"), repeat.days,
            weekdays.mapIndexed { index, day -> NessieOption(day, names[(index + 1) % 7 + 1]) }, session.plan("none"),
            NessieIconName.Calendar) { set(repeat.copy(days = it)) }
    }
    NessiePageMargin {
        LocalDateTimeRow(session.copy, session.plan("repeat.until"), planDay(repeat.until), { set(repeat.copy(until = planDayKey(it))) })
    }
}

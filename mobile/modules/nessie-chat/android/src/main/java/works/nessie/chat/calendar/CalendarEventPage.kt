package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

internal val planScopes = listOf("one", "following", "all")
/** How long before a shift its people are offered to say they have started. */
private const val START_WITHIN = 12 * 3_600_000L

/**
 * One event (`/calendar/events/:id`): everything it says and is linked to,
 * what it asks of the reader, and, for somebody who plans it, changing it.
 */
@Composable
internal fun CalendarEventPage(session: PageSession, id: String) {
    val actions = rememberActions()
    // Removing is at the end of a long page, so what went wrong with it is said there and not at the top.
    val removal = rememberActions()
    val clock = remember(session.copy) { PlanClock(session) }
    val now = rememberPlanNow()
    val path = "$CALENDARS/events/${segment(id)}"
    var changing by remember(id) { mutableStateOf(false) }
    var copying by remember(id) { mutableStateOf<PlanForm?>(null) }
    var removing by remember(id) { mutableStateOf(false) }
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = !changing) { session.get(path) }
    KeepPlanFresh(session, path, read, actions, changing || copying != null || removal.busy != null)
    val detail = read.value
    val event = detail?.obj("event")
    val canChange = detail?.optBoolean("canChange") == true
    val work = event?.text("kind") in setOf("shift", "journey")

    ClientsNativeScreen(session, event?.text("title") ?: session.plan("kind.event"), actions, read,
        session.plan(if (read.accessLost) "resource.gone" else "error"),
        barActions = if (!canChange) emptyList() else listOf(
            NessieBarAction(NessieIconName.Pencil, session.plan("edit.edit")) { changing = true })) {
        if (detail == null || event == null) return@ClientsNativeScreen
        val said = LocalClientsToast.current
        if (changing) CalendarEventEditor(session, null, detail, { changing = false }) {
            changing = false
            actions.refresh()
        }
        copying?.let { form ->
            CalendarEventEditor(session, form, null, { copying = null }) { made ->
                copying = null
                session.open(calendarEventAddress(made))
            }
        }
        if (event.optBoolean("draft")) NessiePageMargin {
            val ofShift = event.text("shiftId").isNotEmpty()
            NessieNotice(session.plan(if (ofShift) "draftJourneyNote" else "draftNote")) {
                if (canChange && !ofShift) NessieButton(session.planCount("publish.publish", 1), {
                    actions.submit("publish", session.plan("problem.failed")) {
                        session.exchange(path, "PATCH", JSONObject().put("draft", false))
                        said(NessieToast(session.planCount("publish.done", 1)))
                        actions.refresh()
                    }
                }, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact, isLoading = actions.busy == "publish",
                    enabled = actions.busy == null)
            }
        }
        OwnStanding(session, detail, now, actions)
        val checks = listedChecks(detail.rows("checks"))
        if (checks.isNotEmpty()) NessieSection(title = session.plan("check.label")) {
            PlanChecks(session, clock, checks, detail.rows("against"), detail.rows("people"), detail.rows("bookables"),
                opens = "otherEventId")
        }
        CalendarEventFacts(session, clock, detail)
        if (canChange) {
            val free = actions.busy == null && removal.busy == null
            removal.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            if (event.text("shiftId").isEmpty()) PageButton(session.plan("edit.duplicate"), free) {
                copying = planFormOf(detail)?.let { form ->
                    form.copy(repeat = PlanForm(form.kind, form.calendar, form.start, form.end).repeat)
                }
            }
            PageButton(session.plan("edit.remove"), free) { removing = true }
        }
        if (removing) RemoveEvent(session, event, { removing = false }) { scope ->
            removing = false
            removal.submit("remove", session.plan("problem.failed")) {
                session.exchange("$path?scope=$scope", "DELETE")
                // The event is gone, so its page is too: back to where it was opened from.
                session.emit("back")
            }
        }
    }
}

/** Asks before removing, and which of its repeats go. */
@Composable
private fun RemoveEvent(session: PageSession, event: JSONObject, close: () -> Unit, remove: (String) -> Unit) {
    val title = session.plan("edit.removeAsk", "title" to event.text("title"))
    val quiet = event.optBoolean("draft") || event.text("kind") == "block"
    val message = session.plan(if (quiet) "edit.removeQuiet" else "edit.removeTold")
    if (event.text("seriesId").isEmpty()) {
        NessieConfirm(true, title, session.plan("edit.remove"), session.plan("cancel"), { remove("one") }, close, message)
        return
    }
    NessieSheet(title, true, close) {
        PageNote(message)
        NessieSection(title = session.plan("scope.askRemove")) {
            planScopes.forEach { scope ->
                NessieListRow(session.plan("scope.$scope"), destructive = true, onClick = { remove(scope) })
            }
        }
    }
}

/**
 * What this shift asks of the reader, with its next step: whether they can,
 * then that they have started and finished. For somebody who is not on it
 * while it still needs people, taking a place.
 */
@Composable
private fun OwnStanding(session: PageSession, detail: JSONObject, now: Date, actions: PageActions) {
    val event = detail.obj("event")
    val canAnswer = detail.optBoolean("canAnswer")
    val canTake = detail.optBoolean("canTake")
    if (event.optBoolean("draft") || !canAnswer && !canTake) return
    val standing = planStanding(event, session.route.user)
    val soon = calendarWireDate(event.text("start"))?.let { it.time - now.time < START_WITHIN } == true
    var declining by remember(event.id) { mutableStateOf(false) }
    var why by remember(event.id) { mutableStateOf("") }
    val base = "$CALENDARS/events/${segment(event.id)}"
    fun send(step: String, body: JSONObject) = actions.submit(step, session.plan("problem.failed")) {
        session.post("$base/$step", body)
        declining = false
        actions.refresh()
    }
    fun answer(value: String) = send("answer", JSONObject().put("answer", value))
    fun decline() {
        actions.clearError()
        declining = true
    }
    fun progress(value: String) = send("progress", JSONObject().put("progress", value))
    @Composable
    fun Step(label: String, primary: Boolean = false, run: () -> Unit) = NessieButton(session.plan(label), run,
        variant = if (primary) NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
        size = NessieButtonSize.Compact, enabled = actions.busy == null)

    val taking = canTake && !canAnswer
    NessiePageMargin {
        NessieNotice(session.plan(if (taking) "answer.needsPeople" else if (standing != null) "answer.is.$standing" else "answer.ask"),
            tone = when (standing) {
                "accepted", "started", "finished" -> NessieTone.Success
                "declined" -> NessieTone.Warning
                else -> NessieTone.Info
            }) {
            NessieButtonRow {
                when {
                    taking -> Step("answer.take", true) { send("take", JSONObject()) }
                    standing == "finished" -> Step("answer.undo") { progress("reset") }
                    standing == "started" -> {
                        Step("answer.finish", true) { progress("finished") }
                        Step("answer.undo") { progress("reset") }
                    }
                    standing == "accepted" -> {
                        if (soon) Step("answer.start", true) { progress("started") }
                        Step("answer.cannot", run = ::decline)
                    }
                    standing == "declined" -> Step("answer.canAfterAll", true) { answer("accepted") }
                    else -> {
                        Step("answer.accept", true) { answer("accepted") }
                        Step("answer.cannot", run = ::decline)
                    }
                }
            }
        }
    }
    if (declining) NessieSheet(session.plan("answer.whyTitle"), true, { declining = false },
        confirm = NessieSheetAction(session.plan("answer.cannot"), actions.busy == null, actions.busy == "answer") {
            send("answer", JSONObject().put("answer", "declined").also { if (why.isNotBlank()) it.put("note", why.trim()) })
        }) {
        PageNote(session.plan("answer.whyHelp"))
        NessiePageMargin {
            NessieFormField(session.plan("answer.why")) {
                NessieTextField(why, { why = it }, session.plan("answer.why"), maxLength = 500)
            }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

/** Opens an address in the person's maps: directions start where they are. */
@Composable
internal fun DirectionsRow(session: PageSession, address: String) {
    val urls = LocalUriHandler.current
    if (address.isBlank()) return
    NessieListRow(session.plan("place.directions"), leading = NessieRowLeading.Icon(NessieIconName.ArrowUpRight),
        onClick = { urls.openUri(Uri.parse("https://www.google.com/maps/dir/").buildUpon().appendQueryParameter("api", "1")
            .appendQueryParameter("destination", address).build().toString()) })
}

/** A customer's name, read from the CRM that holds them; the calendar keeps only which record it is. */
@Composable
internal fun rememberCustomerName(session: PageSession, customer: PlanCustomer?): String? {
    if (customer == null) return null
    val path = customer.recordPath
    val read = readPage(path, 0) {
        session.get(path).also {
            require(it.obj("record").id == customer.recordId && customer.scope.accepts(it.obj("schema")))
        }
    }
    return read.value?.obj("record")?.text("displayName")?.ifBlank { null }
        ?: session.plan(if (read.accessLost) "customer.gone" else "customer.one")
}

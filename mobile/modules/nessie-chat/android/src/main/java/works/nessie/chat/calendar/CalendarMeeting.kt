package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** A time offered for a meeting: the day it was asked for on, and the start when a free stretch was chosen. */
internal data class MeetingDraft(val date: Date, val start: Date? = null)

@Composable
private fun MeetingSetup(session: PageSession, reason: String, openAccounts: () -> Unit) {
    NessieNotice(session.cal("schedule.refusal.$reason"), tone = NessieTone.Warning)
    PageButton(session.cal("schedule.openAccounts"), margin = false, onClick = openAccounts)
}

/** Arranges a meeting on the reader's own connected calendar and invites its guests. [done] says how many were. */
@Composable
internal fun MeetingEditor(
    session: PageSession, draft: MeetingDraft, guest: String, minutes: Int, actions: PageActions,
    people: List<JSONObject>, loadingPeople: Boolean, openAccounts: () -> Unit, done: (Int?) -> Unit,
) {
    val start = remember { draft.start ?: draft.date.atPlanHour(9) }
    var title by remember { mutableStateOf("") }
    var from by remember { mutableStateOf(start) }
    var until by remember { mutableStateOf(Date(start.time + minutes * 60_000L)) }
    var location by remember { mutableStateOf("") }
    var guestText by remember { mutableStateOf<String?>(null) }
    var refusal by remember { mutableStateOf<String?>(null) }
    var guestsInvalid by remember { mutableStateOf(false) }
    var unconfirmed by remember { mutableStateOf<CalendarInterval?>(null) }
    var accessAttempt by remember { mutableIntStateOf(0) }
    val path = "$CALENDAR_MEETINGS/access"
    val access = readPageWithPolicy(path, accessAttempt, clearOnAccessLoss = true) {
        val value = session.get(path).get("refusal")
        MeetingAccess(if (value == JSONObject.NULL) null else value as String)
    }
    val reason = access.value?.refusal
    if (access.loading || access.failed || reason != null) {
        NessiePageMargin {
            when {
                access.loading -> NessieSpinner(label = session.copy("Loading…"))
                access.failed -> NessieErrorState(session.cal("schedule.accessFailed"), layout = NessieStateLayout.Inline,
                    onRetry = { accessAttempt++ })
                reason == "no_provider" -> NessieNotice(session.cal("schedule.noProvider"), tone = NessieTone.Warning)
                reason != null -> MeetingSetup(session, reason, openAccounts)
            }
        }
        PageButton(session.cal("nessie.cancel")) { done(null) }
        return
    }
    val others = people.filter { !it.optBoolean("self") && it.text("userId") != session.route.user }
    val ids = others.map { it.text("userId") }.toSet()
    val addresses = readPage(ids, actions.version) { session.calendarGuests(ids) }
    val loadingGuests = loadingPeople || ids.isNotEmpty() && addresses.loading
    val suggested = ids.mapNotNull { addresses.value?.get(it) } + guest
    val guests = guestText ?: suggested.filter(String::isNotBlank).joinToString(", ")
    val enabled = actions.busy == null && !loadingPeople && unconfirmed == null

    NessiePageMargin { NessieTextField(title, { title = it }, session.cal("nessie.event.title"), enabled = enabled) }
    NessiePageMargin {
        LocalDateTimeRow(session.copy, session.cal("nessie.event.start"), from, { if (enabled) from = it }, mode = NessieDateMode.DateTime)
    }
    NessiePageMargin {
        LocalDateTimeRow(session.copy, session.cal("nessie.event.end"), until, { if (enabled) until = it }, mode = NessieDateMode.DateTime)
    }
    NessiePageMargin { NessieTextField(location, { location = it }, session.cal("nessie.event.place"), enabled = enabled) }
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
        if (refusal == null) PageNote(session.cal("schedule.howItWorks"), margin = false)
        if (guestsInvalid) NessieErrorState(session.copy.text("ClientsCalendar", "schedule.guestsInvalid",
            "max" to MEETING_MOST_GUESTS), layout = NessieStateLayout.Inline)
        refusal?.let { MeetingSetup(session, it, openAccounts) }
    }
    if (actions.busy != "event") unconfirmed?.let { attempt -> CalendarMeetingCheck(session, attempt, actions) { unconfirmed = null } }
    PageButton(session.cal("schedule.create"), enabled && !loadingGuests && title.isNotBlank() && from < until) {
        if (unconfirmed != null) return@PageButton
        guestsInvalid = !guestsAreAddresses(guestAddresses(guests))
        if (guestsInvalid) return@PageButton
        actions.submit("event", session.cal("schedule.failed")) {
            val body = JSONObject().put("title", title.trim()).put("start", wireTime(from)).put("end", wireTime(until))
                .put("guests", JSONArray(guestAddresses(guests)))
            if (location.isNotBlank()) body.put("location", location.trim())
            guestText = guests
            refusal = null
            unconfirmed = CalendarInterval(from, until)
            val invited = try {
                meetingReceipt(session.post(CALENDAR_MEETINGS, body)) ?: return@submit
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
            actions.refresh()
            done(invited)
        }
    }
    PageButton(session.cal("nessie.cancel"), actions.busy == null) { done(null) }
}

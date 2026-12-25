package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Telephone calls: the address they are read at and the words for a call. */
internal object OrgCalls {
    const val BASE = "/api/v1/comms/voice/telephone/"
    private val over = setOf("completed", "failed", "busy", "no-answer", "canceled")
    private val known = over + setOf("queued", "initiated", "ringing", "in-progress")

    fun connected(seconds: Int): String {
        val minutes = seconds / 60
        val rest = twoDigits(seconds % 60)
        return if (minutes < 60) "$minutes:$rest" else "${minutes / 60}:${twoDigits(minutes % 60)}:$rest"
    }

    private fun twoDigits(value: Int): String = value.toString().padStart(2, '0')

    fun isOver(call: JSONObject): Boolean = call.text("endedAt").isNotEmpty() || call.text("status") in over

    fun status(session: AdminSession, call: JSONObject): String {
        val reason = call.text("endedFor")
        if (reason.isNotEmpty()) return session.adminText("sms.callEndedFor.${reason}")
        val status = call.text("status")
        return if (status in known) session.adminText("sms.callStatus.${status}") else status
    }

    /** People's names by their subject. Without the roster a row says that the person is unavailable. */
    suspend fun names(session: AdminSession): Map<String, String> = try {
        OrgPhones.roster(session, "all").associate { it.text("uoaSub") to OrgPhones.name(it) }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        emptyMap()
    }
}

private val phoneKeyboard = KeyboardOptions(keyboardType = KeyboardType.Phone)

private fun monthKey(month: Calendar): String =
    "%04d-%02d".format(Locale.ROOT, month.get(Calendar.YEAR), month.get(Calendar.MONTH) + 1)

/** A year either side of the month on screen, so older bills stay reachable. */
private fun months(locale: Locale, shown: String): List<NessieOption<String>> {
    val year = shown.substringBefore('-').toIntOrNull() ?: return emptyList()
    val month = shown.substringAfter('-').toIntOrNull() ?: return emptyList()
    val names = SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "yMMMM"), locale)
    return (12 downTo -12).map { offset ->
        val day = GregorianCalendar().apply {
            clear()
            set(year, month - 1, 1)
            add(Calendar.MONTH, offset)
        }
        NessieOption(monthKey(day), names.format(day.time))
    }
}

/** What the team's people spent on calls in a month. */
@Composable
internal fun OrgCallUsage(session: AdminSession) {
    var month by remember { mutableStateOf(monthKey(GregorianCalendar())) }
    var names by remember { mutableStateOf(emptyMap<String, String>()) }
    val locale = session.page.copy.locale
    OrgSelect(session.adminText("sms.callUsageMonth"), month, remember(locale, month) { months(locale, month) }) {
        month = it
    }
    OrgLoaded(session, OrgCalls.BASE + "usage?month=" + month, session.adminText("sms.callUsageFailed"),
        poll = { usage ->
            if (usage.rows("people").any { it.optInt("unsettledCalls") > 0 }) 10_000L else null
        }) { answer, _ ->
        val people = answer.rows("people")
        if (people.isEmpty()) {
            NessieEmptyState(session.adminText("sms.callUsageEmpty"), icon = NessieIconName.Phone)
        } else {
            LaunchedEffect(month) { names = OrgCalls.names(session) }
            NessieSection(footer = session.adminText("sms.callUsageModelCharges")) {
                for (person in people) key(person.text("subject")) { UsageRow(session, person, names) }
            }
        }
    }
}

@Composable
private fun UsageRow(session: AdminSession, person: JSONObject, names: Map<String, String>) {
    val subject = person.text("subject")
    val unsettled = person.optInt("unsettledCalls")
    val name = if (subject.isEmpty()) session.adminText("sms.callUsageOutside")
        else names[subject] ?: (session.adminText("sms.memberUnavailable") + " · " + subject.takeLast(6))
    val minutes = OrgFormat.number(session, person.optDouble("billedMinutes", 0.0))
    NessieDataRow(name, subtitle = session.adminText("sms.callUsageBilledMinutes", "minutes" to minutes),
        status = if (unsettled > 0) session.adminText("sms.callUsagePending", "count" to unsettled) else null,
        cells = listOf(
            NessieDataCell(session.adminText("sms.callUsageCount"),
                OrgFormat.number(session, person.optDouble("calls", 0.0))),
            NessieDataCell(session.adminText("sms.callUsageDuration"),
                OrgCalls.connected(person.optInt("connectedSeconds"))),
            NessieDataCell(session.adminText("sms.callUsageCredits"), person.text("phoneCredits")),
        ))
}

/** A number's calls: placing one, and ending, transferring or reading one that was made. */
@Composable
internal fun OrgNumberCalls(session: AdminSession, number: JSONObject) {
    val allowed = number.optBoolean("voiceAllowed")
    if (!allowed) OrgNote(session.adminText("sms.callSelectResponder"))
    OrgLoaded(session, OrgCalls.BASE + "calls", session.adminText("sms.callsLoadFailed"),
        poll = { answer -> if (answer.rows("calls").any { !OrgCalls.isOver(it) }) 5_000L else null }) {
            answer, reload ->
        if (allowed && number.text("status") in setOf("active", "setup")) Dial(session, number.id, reload)
        val own = number.text("number")
        History(session, answer.rows("calls").filter { it.text("fromNumber") == own || it.text("toNumber") == own },
            reload)
    }
}

@Composable
private fun Dial(session: AdminSession, numberId: String, reload: () -> Unit) {
    val action = rememberOrgAction(numberId)
    var destination by remember { mutableStateOf("") }
    // Kept until the call is placed, so pressing again after a lost answer does not ring twice.
    var attempt by remember { mutableStateOf(UUID.randomUUID().toString()) }
    val to = destination.trim()
    OrgField(session.adminText("sms.callDestination"), destination, { destination = it },
        help = session.adminText("sms.domesticCallsOnly"), placeholder = "+44…", limit = 30, keyboard = phoneKeyboard)
    OrgProblem(session, action)
    OrgButton(session.adminText("sms.placeCall"), primary = true, loading = action.busy,
        enabled = OrgPhones.isNumber(to)) {
        action.run("call", { session.orgMessage(it, session.adminText("sms.callStartFailed")) }) {
            session.post(OrgCalls.BASE + "calls",
                orgBody("numberId" to numberId, "to" to to, "idempotencyKey" to attempt))
            destination = ""
            attempt = UUID.randomUUID().toString()
            reload()
        }
    }
}

@Composable
private fun History(session: AdminSession, calls: List<JSONObject>, reload: () -> Unit) {
    var names by remember { mutableStateOf(emptyMap<String, String>()) }
    var opened by remember { mutableStateOf<String?>(null) }
    val named = calls.any { it.text("participantSubject").isNotEmpty() }
    LaunchedEffect(named) { if (named) names = OrgCalls.names(session) }
    fun other(call: JSONObject): String =
        if (call.text("direction") == "inbound") call.text("fromNumber") else call.text("toNumber")
    fun participant(call: JSONObject): String {
        val subject = call.text("participantSubject")
        return if (subject.isEmpty()) session.adminText("sms.callUsageOutside")
            else names[subject] ?: session.adminText("sms.memberUnavailable")
    }
    if (calls.isEmpty()) NessieEmptyState(session.adminText("sms.noCalls"), icon = NessieIconName.Phone)
    else OrgPaged(session, calls) { shown ->
        NessieSection(title = session.adminText("sms.callsTitle")) {
            for (call in shown) key(call.id) {
                NessieListRow(other(call),
                    subtitle = OrgFormat.moment(session, call.text("createdAt")) + " · " + participant(call),
                    meta = OrgCalls.status(session, call), leading = NessieRowLeading.Icon(NessieIconName.Phone),
                    accessory = NessieRowAccessory.Chevron, onClick = { opened = call.id })
            }
        }
    }
    val call = calls.firstOrNull { it.id == opened }
    if (call != null) NessieSheet(other(call), true, { opened = null }, size = NessieSheetSize.Large) {
        OrgCall(session, call, participant(call), reload)
    }
}

/** One call: what it cost, what can still be done with it, and what the agent said. */
@Composable
private fun OrgCall(session: AdminSession, call: JSONObject, participant: String, changed: () -> Unit) {
    val action = rememberOrgAction(call.id)
    val path = OrgCalls.BASE + "calls/" + segment(call.id)
    val transferred = call.obj("transfer").text("to")
    val live = call.text("endedAt").isEmpty()
    val status = call.text("status")
    NessieSection {
        NessieValueRow(session.adminText("sms.callState"), OrgCalls.status(session, call))
        NessieValueRow(session.adminText("sms.callTime"), OrgFormat.moment(session, call.text("createdAt")))
        NessieValueRow(session.adminText("sms.callParticipant"), participant)
        NessieValueRow(session.adminText("sms.callDuration"),
            if (call.orgNumber("durationSeconds") == null) "—"
            else OrgCalls.connected(call.optInt("durationSeconds")))
        NessieValueRow(session.adminText("sms.callCredits"), call.text("consumedCredits").ifEmpty { "—" })
        if (transferred.isNotEmpty()) {
            NessieListRow(session.adminText("sms.callTransferredTo", "number" to transferred))
        }
    }
    OrgProblem(session, action)
    if (live && status == "in-progress" && transferred.isEmpty()) Transfer(session, path, action, changed)
    if (live && status in setOf("initiated", "ringing", "in-progress")) {
        OrgButton(session.adminText("sms.endCall"), destructive = true, loading = action.running == "end",
            enabled = !action.busy) {
            action.run("end", { session.orgMessage(it, session.adminText("sms.callEndFailed")) }) {
                session.post("$path/end")
                changed()
            }
        }
    }
    if (call.optBoolean("historyAvailable")) Said(session, path)
}

@Composable
private fun Transfer(session: AdminSession, path: String, action: OrgAction, changed: () -> Unit) {
    var target by remember { mutableStateOf("") }
    var attempt by remember { mutableStateOf(UUID.randomUUID().toString()) }
    val to = target.trim()
    OrgField(session.adminText("sms.callTransferDestination"), target, { target = it }, placeholder = "+44…",
        limit = 30, keyboard = phoneKeyboard)
    OrgButton(session.adminText("sms.transferCall"), loading = action.running == "transfer",
        enabled = !action.busy && OrgPhones.isNumber(to)) {
        action.run("transfer", { session.orgMessage(it, session.adminText("sms.callTransferFailed")) }) {
            session.post("$path/transfer", orgBody("to" to to, "idempotencyKey" to attempt))
            target = ""
            attempt = UUID.randomUUID().toString()
            changed()
        }
    }
}

@Composable
private fun Said(session: AdminSession, path: String) = OrgLoaded(
    session, "$path/history", session.adminText("sms.callHistoryFailed"),
) { answer, _ ->
    val entries = answer.rows("entries")
    NessieSection(title = session.adminText("sms.callHistory"), footer = session.adminText("sms.callHistoryScope")) {
        if (entries.isEmpty()) NessieListRow(session.adminText("sms.callHistoryEmpty"), titleLines = 3)
        for (entry in entries) key(entry.id) {
            NessieListRow(entry.text("text"), subtitle = OrgFormat.moment(session, entry.text("receivedAt")),
                titleLines = 40)
        }
    }
    if (answer.optBoolean("truncated")) {
        OrgNote(session.adminText("sms.callHistoryTruncated"), NessieTone.Warning)
    }
}

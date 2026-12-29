package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*
import java.text.Normalizer
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Date

/** Every computer's last T3 list, which is also where the groups a session may join come from. */
internal const val DEV_T3_LISTS = "$DEV_API/machines/t3-sessions"

/** The groups the reader's sessions already carry, each once, in name order. */
internal fun devKnownGroups(lists: List<JSONObject>): List<JSONObject> = lists
    .filter { it.optBoolean("enabled") && !it.optBoolean("serviceOnly") }
    .flatMap { it.obj("snapshot").rows("rows") }
    .sortedByDescending { it.text("updatedAt") }
    .map { it.obj("group") }
    .filter { it.id.isNotBlank() }
    .distinctBy { it.id }
    .sortedWith(compareBy<JSONObject> { it.text("name").lowercase() }.thenBy { it.id })

/** The session a change is about: where the change is sent, what it is called, and how it stands. */
internal class DevOrganizeSubject(
    val path: String, val title: String, val computer: String, val state: JSONObject, val working: Boolean,
) {
    val archived get() = state.optBoolean("archived") || state.text("archivedAt").isNotEmpty()
    val settled get() = state.optBoolean("settled") || state.text("settledAt").isNotEmpty()
    val snoozedUntil get() = devInstant(state.text("snoozedUntil"))?.takeIf { it.isAfter(Instant.now()) }

    companion object {
        fun thread(machine: String, row: JSONObject, computer: String, title: String) = DevOrganizeSubject(
            "/api/v1/executors/${segment(machine)}/t3-sessions/${segment(row.id)}", title, computer, row,
            row.optBoolean("running") || row.text("section") == "working")

        /** A ticket's session, which the server moves by its own id. */
        fun session(session: JSONObject) = DevOrganizeSubject(
            "$DEV_API/sessions/${segment(session.id)}", session.text("title"), session.obj("machine").text("label"),
            session.obj("organize"), session.text("state") in setOf("working", "starting", "waiting"))
    }
}

internal fun devInstant(raw: String): Instant? = runCatching { Instant.parse(raw) }.getOrNull()

/** Why a change was not made, in the reader's words, and the ticket that holds the session. */
private class DevOrganizeRefusal(val title: String, val body: String, val ticketId: String = "")

private val devOrganizeErrors = mapOf(
    "groups_unsupported" to "groupsUnsupported", "groups_disabled" to "groupsDisabled",
    "organize_unsupported" to "organizeUnsupported", "access_too_low" to "accessTooLow", "busy" to "busy",
    "offline" to "offline", "denied" to "denied", "gone" to "gone", "refused" to "other",
    "ticket_hold" to "ticketHold", "approval" to "approval", "archived" to "alreadyArchived",
    "group_changed" to "groupChanged", "not_sent" to "notSent",
)

/** Sends one change; null when it was made. */
private suspend fun devOrganize(
    session: PageSession, subject: DevOrganizeSubject, input: JSONObject,
): DevOrganizeRefusal? {
    var code = "unknown"
    var hold = JSONObject()
    try {
        val result = session.post("${subject.path}/organize", input)
        if (result.optBoolean("ok")) return null
        code = result.text("code")
        hold = result.obj("ticketHold")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        val refused = setOf("HTTP_400", "HTTP_401", "HTTP_403", "HTTP_404", "HTTP_422")
        if (error is PageFailure && error.code in refused) code = "not_sent"
    }
    val values = arrayOf<Pair<String, Any?>>(
        "computer" to subject.computer, "ticket" to hold.text("key"), "title" to subject.title)
    if (code == "unknown") return DevOrganizeRefusal(
        session.dev("t3Organize.unknown.title", *values), session.dev("t3Organize.unknown.body"))
    val body = if (code == "working") session.dev("t3Organize.blocked.working")
    else session.dev("t3Organize.error." + (devOrganizeErrors[code] ?: "other"), *values)
    return DevOrganizeRefusal(session.dev("t3Organize.error.title", *values), body, hold.text("taskId"))
}

/**
 * The one organize menu: what the web's menu offers, for a list row, a session page and a session log.
 * `groups` null reads them when the menu appears. `more` stands under a line at the end. A ticket's screen offers
 * no pin and no snooze.
 */
@Composable
internal fun DevOrganizeMenu(
    session: PageSession, subject: DevOrganizeSubject, actions: PageActions,
    groups: List<JSONObject>? = null, ticketScope: Boolean = false, more: List<NessieMenuItem> = emptyList(),
    button: @Composable (List<List<NessieMenuItem>>) -> Unit = { NessieMoreButton(it) }, moved: () -> Unit,
) {
    var read by remember(subject.path) { mutableStateOf(emptyList<JSONObject>()) }
    var refusal by remember(subject.path) { mutableStateOf<DevOrganizeRefusal?>(null) }
    var sheet by remember(subject.path) { mutableStateOf("") }
    var name by remember(subject.path) { mutableStateOf("") }
    var moment by remember(subject.path) { mutableStateOf(Date()) }
    if (groups == null && subject.state.optBoolean("supportsGroups")) LaunchedEffect(subject.path) {
        try {
            read = devKnownGroups(session.page(DEV_T3_LISTS).rows("data"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            read = emptyList()
        }
    }
    val known = groups ?: read

    fun submit(input: JSONObject) {
        actions.submit("organize:${subject.path}", session.dev("t3Organize.unknown.body")) {
            refusal = devOrganize(session, subject, input)
            if (refusal == null) {
                sheet = ""
                name = ""
            }
            moved()
        }
    }
    fun item(
        key: String, action: String, title: String = session.dev("t3Organize.$key"), blocked: String? = null,
        extra: JSONObject = JSONObject(),
    ) = NessieMenuItem(
        if (blocked == null) title else "$title · $blocked",
        enabled = blocked == null && actions.busy == null, id = key,
    ) { submit(extra.put("action", action)) }

    fun snoozeItems(): List<NessieMenuItem> {
        val zone = ZoneId.systemDefault()
        val now = ZonedDateTime.now(zone)
        fun morning(days: Long) = now.plusDays(days).withHour(9).withMinute(0).withSecond(0).withNano(0)
        val monday = morning(((8 - now.dayOfWeek.value) % 7).let { if (it == 0) 7L else it.toLong() })
        val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(session.copy.locale)
            .format(monday)
        val prefix = session.dev("t3Organize." + if (subject.snoozedUntil != null) "changeTime" else "snooze") + " · "
        fun snooze(key: String, until: ZonedDateTime, words: String) = item(
            key, "snooze", prefix + words, extra = cardJson("snoozedUntil" to until.toInstant().toString()))
        return buildList {
            add(snooze("snoozeIn3Hours", now.plusHours(3), session.dev("t3Organize.snoozeIn3Hours")))
            // On a Sunday the next Monday is tomorrow, so "tomorrow" is left out.
            if (now.dayOfWeek != DayOfWeek.SUNDAY) add(
                snooze("snoozeTomorrow", morning(1), session.dev("t3Organize.snoozeTomorrow", "time" to time)))
            add(snooze("snoozeMonday", monday, session.dev("t3Organize.snoozeMonday", "time" to time)))
            add(NessieMenuItem(prefix + session.dev("t3Organize.snoozePick"), id = "pick") {
                moment = Date.from(subject.snoozedUntil ?: Instant.now().plusSeconds(10_800))
                refusal = null
                sheet = "snooze"
            })
        }
    }

    fun groupItems(): List<NessieMenuItem> {
        val heading = session.dev("t3Organize.group") + " · "
        if (!subject.state.optBoolean("supportsGroups")) {
            val key = if (subject.state.text("groupsAvailability") == "disabled") "error.groupsDisabled"
            else "blocked.version"
            return listOf(item(
                "group", "ungroup", blocked = session.dev("t3Organize.$key", "computer" to subject.computer)))
        }
        val current = subject.state.obj("group").id
        return known.map { group ->
            NessieMenuItem(heading + group.text("name"), isSelected = group.id == current, id = "group:${group.id}") {
                submit(cardJson("action" to "group", "group" to group))
            }
        } + NessieMenuItem(
            heading + session.dev("t3Organize.noGroup"), isSelected = subject.state.isNull("group"), id = "no-group",
        ) { submit(cardJson("action" to "ungroup")) } +
            NessieMenuItem(heading + session.dev("t3Organize.newGroup"), id = "new-group") {
                name = ""
                refusal = null
                sheet = "group"
            }
    }

    val sections = if (subject.archived) listOf(listOf(item("restore", "unarchive"))) else buildList {
        val hold = subject.state.obj("ticketHold").text("key")
        val blocked = when {
            hold.isNotEmpty() -> session.dev("t3Organize.blocked.ticket", "ticket" to hold)
            subject.working -> session.dev("t3Organize.blocked.working")
            else -> null
        }
        if (!ticketScope && !subject.settled) {
            val pin = if (subject.state.optBoolean("pinned")) "unpin" else "pin"
            add(listOf(if (subject.snoozedUntil != null) item("wake", "unsnooze") else item(pin, pin)))
            add(snoozeItems())
        }
        add(listOf(
            if (subject.settled) item("unsettle", "unsettle") else item("settle", "settle", blocked = blocked)))
        add(groupItems())
        if (subject.state.optBoolean("supportsArchive")) add(listOf(item("archive", "archive", blocked = blocked)))
    }
    Box { button(if (more.isEmpty()) sections else sections + listOf(more)) }

    val past = !moment.after(Date())
    val trimmed = name.trim()
    NessieSheet(
        session.dev("t3Organize.snoozeDialog.title"), sheet == "snooze", { sheet = "" },
        confirm = NessieSheetAction(
            session.dev("t3Organize.snoozeDialog.confirm"), enabled = !past, isLoading = actions.busy != null,
        ) { submit(cardJson("action" to "snooze", "snoozedUntil" to moment.toInstant().toString())) },
    ) {
        NessieText(session.dev("t3Organize.snoozeDialog.lead", "title" to subject.title))
        NessieDateField(
            session.dev("t3Organize.snoozeDialog.when"), moment, { moment = it }, mode = NessieDateMode.DateTime,
            locale = session.copy.locale)
        NessieText(
            session.dev("t3Organize.snoozeDialog.help", "zone" to ZoneId.systemDefault().id),
            role = NessieTextRole.Caption)
        if (past) NessieNotice(session.dev("t3Organize.snoozeDialog.past"), tone = NessieTone.Danger)
        refusal?.let { NessieNotice(it.body, tone = NessieTone.Danger) }
    }
    NessieSheet(
        session.dev("t3Organize.groupDialog.title"), sheet == "group", { sheet = "" },
        confirm = NessieSheetAction(
            session.dev("t3Organize.groupDialog.confirm"), enabled = trimmed.length in 1..80,
            isLoading = actions.busy != null,
        ) {
            fun fold(value: String) = Normalizer.normalize(value, Normalizer.Form.NFC).lowercase()
            val same = known.firstOrNull { fold(it.text("name")) == fold(trimmed) }
            submit(if (same != null) cardJson("action" to "group", "group" to same)
                else cardJson("action" to "create_group", "name" to trimmed))
        },
    ) {
        NessieText(session.dev("t3Organize.groupDialog.lead"))
        NessieTextField(name, { name = it }, session.dev("t3Organize.groupDialog.name"))
        refusal?.let { NessieNotice(it.body, tone = NessieTone.Danger) }
    }
    val refused = refusal?.takeIf { sheet.isEmpty() }
    NessieSheet(refused?.title.orEmpty(), refused != null, { refusal = null }) {
        refused?.let { value ->
            NessieText(value.body)
            if (value.ticketId.isNotEmpty()) NessieButton(session.dev("t3Organize.error.openTicket"), onClick = {
                refusal = null
                session.open(devTicketPath(value.ticketId))
            })
        }
    }
}

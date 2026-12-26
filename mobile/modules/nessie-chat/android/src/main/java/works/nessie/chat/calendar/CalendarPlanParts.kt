package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** The minute the calendar shows as now, moving on by itself. */
@Composable
internal fun rememberPlanNow(): Date {
    val now by produceState(Date()) {
        while (true) {
            value = Date()
            kotlinx.coroutines.delay(60_000L - value.time % 60_000L)
        }
    }
    return now
}

/** The four parts of the calendar: the reader's own days, the team's time, the shifts, and what they are made of. */
@Composable
internal fun CalendarTabs(session: PageSession, current: String) {
    // The day stays: another part of the same day is the next question.
    val day = session.clientsQueryValues()["day"]
    NessieTabStrip(current, { next ->
        if (next != current) session.open(clientsQuery("/calendar", mapOf("tab" to next, "day" to day)))
    },
        listOf("mine", "team", "shifts", "setup").map { NessieTab(it, session.plan("tab.$it")) })
}

/** Which days: how many at once, then the ones shown between the way back and the way on, and today while it is elsewhere. */
@Composable
internal fun PlanDates(
    session: PageSession, clock: PlanClock, range: PlanRange, now: Date, views: List<String> = PlanRange.views,
    change: (Map<String, String?>) -> Unit,
) {
    fun show(day: Date?) = change(mapOf("day" to day?.let(::planDayKey)))
    NessiePageMargin {
        NessieSegmentedControl(session.plan("view.label"), range.view, { change(mapOf("view" to it)) },
            views.map { NessieOption(it, session.plan("view.$it")) })
    }
    NessiePageMargin {
        Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(NessieSpace.s8), Alignment.CenterVertically) {
            NessieIconButton(NessieIconName.ChevronLeft, session.plan("step.${range.view}.back"), { show(range.move(-1)) })
            Box(Modifier.weight(1f)) { LocalDateTimeRow(session.copy, clock.heading(range), range.shown, ::show) }
            NessieIconButton(NessieIconName.ChevronRight, session.plan("step.${range.view}.on"), { show(range.move(1)) })
        }
    }
    if (!range.showsToday(now)) NessieChipStrip { NessieChip(session.plan("today"), onClick = { show(null) }) }
}

/** Names for a row: everybody, or as many as fit it, then how many more. */
internal fun PageSession.planNames(event: JSONObject, people: List<JSONObject>): String {
    if (event.optBoolean("everyone")) return plan("everyone")
    val names = peopleOn(event).map { user -> planName(people.firstOrNull { it.text("userId") == user }) }
    return if (names.size <= 3) names.joinToString(", ")
        else names.take(2).joinToString(", ") + " " + "+${names.size - 2}"
}

/** One thing on somebody's day: when, what, where and with whom, opening its page. */
@Composable
internal fun PlanRow(
    session: PageSession, clock: PlanClock, entry: PlanEntry, day: Date?, people: List<JSONObject>,
    warning: String? = null, open: (PlanEntry) -> Unit,
) {
    val event = entry.event
    val missing = event?.let(::openPlaces) ?: 0
    val leg = event?.text("leg").orEmpty()
    // A journey is its shift's: which crew it is stands on the shift.
    val lines = listOf(
        clock.on(entry, day), if (leg.isEmpty()) "" else session.plan("travel.$leg"), entry.place,
        event?.let { session.planNames(it, people) }.orEmpty(),
        if (leg.isEmpty()) event?.optJSONObject("crew")?.text("name").orEmpty() else "",
    ).filter(String::isNotBlank).distinct()
    val marks = listOfNotNull(
        session.plan("mark.unanswered").takeIf { entry.unanswered },
        session.plan("standing.declined").takeIf { entry.declined },
        if (missing > 0) session.planCount("mark.open", missing) else null, warning,
    )
    NessieListRow(entry.title,
        subtitle = (listOf(lines.joinToString(" · ")) + marks).joinToString("\n"), subtitleLines = 3 + marks.size * 2,
        leading = NessieRowLeading.Icon(planIcon(entry.kind), if (warning != null || missing > 0) NessieTone.Warning else planTone(entry)),
        accessory = when {
            entry.draft -> NessieRowAccessory.Pill(session.plan("draft"))
            entry.done -> NessieRowAccessory.Pill(session.plan("ticket.done"), NessieTone.Success)
            entry.address != null || entry.connected != null -> NessieRowAccessory.Chevron
            else -> null
        },
        accessibilityLabel = (listOf(session.plan("kind.${entry.kind}"), entry.title) + lines + marks +
            listOfNotNull(session.plan("draft").takeIf { entry.draft })).joinToString(", "),
        onClick = if (entry.address != null || entry.connected != null) ({ open(entry) }) else null)
}

/**
 * Ends typing in a form a sheet has just opened over. A field left being typed
 * in brings the keyboard back over the form when the sheet closes.
 */
@Composable
internal fun StopTyping() {
    val focus = LocalFocusManager.current
    LaunchedEffect(Unit) { focus.clearFocus() }
}

/** One of several, chosen from a list that opens over the page. */
@Composable
internal fun PlanChoice(
    label: String, value: String, options: List<NessieOption<String>>, none: String? = null,
    icon: NessieIconName? = null, enabled: Boolean = true, choose: (String) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    val all = listOfNotNull(none?.let { NessieOption("", it) }) + options
    NessieListRow(label, subtitle = all.firstOrNull { it.value == value }?.title ?: none,
        leading = icon?.let { NessieRowLeading.Icon(it) }, accessory = NessieRowAccessory.Chevron,
        onClick = if (enabled) ({ picking = true }) else null)
    if (picking) {
        StopTyping()
        NessieSelectSheet(label, true, { picking = false }, all, none.orEmpty(), value) {
            picking = false
            choose(it)
        }
    }
}

/** Any number of several, said once: when the list over the page is closed. */
@Composable
internal fun PlanChoices(
    label: String, values: List<String>, options: List<NessieOption<String>>, none: String,
    icon: NessieIconName? = null, enabled: Boolean = true, choose: (List<String>) -> Unit,
) {
    var picked by remember { mutableStateOf<List<String>?>(null) }
    val chosen = options.filter { it.value in values }.joinToString(", ") { it.title }
    NessieListRow(label, subtitle = chosen.ifEmpty { none }, leading = icon?.let { NessieRowLeading.Icon(it) },
        accessory = NessieRowAccessory.Chevron, onClick = if (enabled) ({ picked = values }) else null)
    picked?.let { now ->
        StopTyping()
        NessieSelectSheet(label, true, {
            picked = null
            if (now.toSet() != values.toSet()) choose(options.map { it.value }.filter(now::contains))
        }, options, none, now) { picked = it }
    }
}

internal fun PageSession.planPeople(people: List<JSONObject>): List<NessieOption<String>> =
    people.filter { it.text("userId").isNotEmpty() }
        .map { NessieOption(it.text("userId"), planName(it), icon = NessieIconName.Person) }

internal fun List<JSONObject>.planOptions(detail: String? = null, icon: NessieIconName? = null) =
    map { NessieOption(it.id, it.text("name"), detail = detail?.let(it::text)?.ifEmpty { null }, icon = icon) }

/** A number a person types, kept as they typed it. */
@Composable
internal fun PlanNumber(label: String, value: String, help: String? = null, change: (String) -> Unit) {
    NessiePageMargin {
        NessieFormField(label, help = help) {
            NessieTextField(value, { typed -> change(typed.filter { it.isDigit() || it == ',' || it == '.' }) }, label,
                keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                    keyboardType = androidx.compose.ui.text.input.KeyboardType.Decimal))
        }
    }
}

/** Every page of the calendar reads itself again when something changes, and when the reader comes back to it. */
@Composable
internal fun KeepPlanFresh(session: PageSession, key: String, read: Read<*>, actions: PageActions, editing: Boolean = false) {
    val busy = read.loading || actions.busy != null || editing
    HoldLaunchPush(session, editing)
    RefreshVisiblePage(session, busy) { actions.refresh() }
    if (!read.accessLost) InboxLive(session, "calendar:$key", 120_000L, busy) { actions.refresh() }
}

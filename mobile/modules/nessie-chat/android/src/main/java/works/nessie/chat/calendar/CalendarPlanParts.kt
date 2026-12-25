package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Calendar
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

/** The days on screen, for how much of the calendar the reader looks at. */
internal data class PlanRange(val view: String, val shown: Date) {
    val first: Date = when (view) {
        "week" -> startOfPlanWeek(shown)
        "month" -> Calendar.getInstance().also { it.time = startOfPlanDay(shown); it.set(Calendar.DAY_OF_MONTH, 1) }.time
        else -> startOfPlanDay(shown)
    }
    val end: Date = move(1)
    val span get() = CalendarInterval(first, end)
    val days: List<Date>
        get() = generateSequence(first) { it.plusPlanDays(1) }.takeWhile { it < end }.toList()

    /** The start of the range [steps] on: a day, a week or a month at a time. */
    fun move(steps: Int): Date = Calendar.getInstance().also {
        it.time = first
        when (view) {
            "week" -> it.add(Calendar.DATE, 7 * steps)
            "month" -> it.add(Calendar.MONTH, steps)
            else -> it.add(Calendar.DATE, steps)
        }
    }.time

    companion object {
        val views = listOf("day", "week", "month")
        fun of(query: Map<String, String?>, usual: String) = PlanRange(
            when (query["view"]) { "day" -> "day"; "week" -> "week"; "month", "list" -> "month"; else -> usual },
            planDay(query["day"]),
        )
    }
}

/** Which days: how many at once, the one shown, and the way back and on. */
@Composable
internal fun PlanDates(session: PageSession, clock: PlanClock, range: PlanRange, change: (Map<String, String?>) -> Unit) {
    NessiePageMargin {
        NessieSegmentedControl(session.plan("view.label"), range.view, { change(mapOf("view" to it)) },
            PlanRange.views.map { NessieOption(it, session.plan("view.$it")) })
    }
    val heading = when (range.view) {
        "day" -> clock.long(range.first)
        "week" -> clock.week(range.first)
        else -> clock.month(range.first)
    }
    NessiePageMargin {
        LocalDateTimeRow(session.copy, heading, range.shown, { change(mapOf("day" to planDayKey(it))) })
    }
    NessieChipStrip {
        NessieChip(session.plan("step.${range.view}.back"), icon = NessieIconName.ChevronLeft,
            onClick = { change(mapOf("day" to planDayKey(range.move(-1)))) })
        NessieChip(session.plan("today"), onClick = { change(mapOf("day" to null)) })
        NessieChip(session.plan("step.${range.view}.on"), icon = NessieIconName.ChevronRight,
            onClick = { change(mapOf("day" to planDayKey(range.move(1)))) })
    }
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
    val lines = listOf(
        clock.on(entry, day), entry.place, event?.let { session.planNames(it, people) }.orEmpty(),
        event?.optJSONObject("crew")?.text("name").orEmpty(),
    ).filter(String::isNotBlank).distinct()
    val marks = listOfNotNull(
        session.plan("mark.unanswered").takeIf { entry.unanswered },
        session.plan("standing.declined").takeIf { entry.declined },
        if (missing > 0) session.planCount("mark.open", missing) else null, warning,
    )
    NessieListRow(entry.title,
        subtitle = (listOf(lines.joinToString(" · ")) + marks).joinToString("\n"), subtitleLines = 2 + marks.size * 2,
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
    if (picking) NessieSelectSheet(label, true, { picking = false }, all, none.orEmpty(), value) {
        picking = false
        choose(it)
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

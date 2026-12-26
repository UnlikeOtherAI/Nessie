package works.nessie.chat

import androidx.compose.runtime.Composable
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

/** What a row of the shifts is called, how full it is, and where it opens. */
internal class ShiftRowWords(
    val session: PageSession, val clock: PlanClock, val range: PlanRange, val by: String, val people: List<JSONObject>,
) {
    fun isNamed(row: ShiftRow) = row.key != OPEN_ROW && row.key != NONE_ROW

    fun name(row: ShiftRow) = when {
        row.key == OPEN_ROW -> session.plan("rows.open")
        row.key == NONE_ROW -> session.plan("rows.none.$by")
        row.person != null -> session.planName(row.person)
        else -> row.name
    }

    fun leading(row: ShiftRow): NessieRowLeading = when (by) {
        "person" -> NessieRowLeading.Avatar(row.person?.text("displayName")?.ifBlank { null } ?: session.plan("someone"))
        "crew" -> NessieRowLeading.Icon(NessieIconName.Users)
        "project" -> NessieRowLeading.Icon(NessieIconName.Folder)
        "place" -> NessieRowLeading.Icon(NessieIconName.Pin)
        else -> NessieRowLeading.Icon(NessieIconName.Tools)
    }

    /** A person's planned hours beside the hours they work, when they work any; anything else's shifts. */
    fun load(row: ShiftRow): String? {
        val person = row.person ?: return row.events.count { it.text("kind") == "shift" }.takeIf { it > 0 }
            ?.let { session.planCount("rows.shifts", it) }
        val planned = plannedMinutes(row.events, row.key, range.span)
        val hours = workingMinutes(person, range.span)?.takeIf { it > 0 }
        return when {
            hours != null -> session.plan("rows.hours", "planned" to clock.duration(planned), "hours" to clock.duration(hours))
            planned > 0 -> clock.duration(planned)
            else -> null
        }
    }

    fun open(row: ShiftRow) = session.open(when (by) {
        // A person opens as their whole week: shifts beside everything else they show the team.
        "person" -> clientsQuery("/calendar",
            mapOf("tab" to "team", "view" to "week", "day" to planDayKey(range.first), "people" to row.key))
        "crew" -> "/calendar/crews/${segment(row.key)}"
        "project" -> "/projects/${segment(row.key)}"
        "place" -> "/calendar/places/${segment(row.key)}"
        else -> "/calendar/bookables/${segment(row.key)}"
    })

    fun entries(row: ShiftRow, now: Date): List<PlanEntry> =
        row.events.mapNotNull { planEntry(it, session.route.user, now) }.sortedBy { it.start }
}

/** Everybody, or everything, over the same hours or the same days: who works when, and who has nothing on. */
@Composable
internal fun ShiftRoster(rows: List<ShiftRow>, words: ShiftRowWords, warnings: Map<String, String>, now: Date) {
    val timed = rows.flatMap { it.events }.filter { !it.optBoolean("allDay") }.mapNotNull(::calendarEventInterval)
    val axis = PlanAxis.of(words.range.days, timed)
    PlanLanes(words.session, words.clock, rows.filter { words.isNamed(it) || it.events.isNotEmpty() }.map { row ->
        PlanLane(words.name(row), words.load(row), axis, row.person?.let { workingTime(it, words.range.span) },
            words.entries(row, now), if (words.isNamed(row)) ({ words.open(row) }) else null)
    }, now, { if (it.id in warnings) NessieTone.Warning else shiftTone(it) }) { entry ->
        entry.address?.let { words.session.open(it) }
    }
}

/** The same rows with everything their shifts say. [begin] plans a shift for one; null for somebody who does not plan. */
@Composable
internal fun ShiftSections(
    rows: List<ShiftRow>, words: ShiftRowWords, warnings: Map<String, String>, now: Date, begin: ((String) -> Unit)?,
) {
    val session = words.session
    val day = words.range.first.takeIf { words.range.view == "day" }
    val (busy, idle) = rows.partition { it.events.isNotEmpty() }
    busy.forEach { row ->
        val named = words.isNamed(row)
        NessieSection(title = if (named) null else words.name(row)) {
            if (named) NessieListRow(words.name(row), subtitle = words.load(row), isEmphasized = true,
                leading = words.leading(row), accessory = NessieRowAccessory.Chevron,
                accessibilityLabel = session.plan("resource.open", "name" to words.name(row)), onClick = { words.open(row) })
            words.entries(row, now).forEach { entry ->
                PlanRow(session, words.clock, entry, day, words.people, warnings[entry.id]) { session.open(it.address!!) }
            }
        }
    }
    val quiet = idle.filter(words::isNamed)
    if (quiet.isNotEmpty()) NessieSection(title = session.plan("rows.nothing")) {
        quiet.forEach { row ->
            NessieListRow(words.name(row), subtitle = words.load(row), leading = words.leading(row),
                accessory = if (begin == null) NessieRowAccessory.Chevron else NessieRowAccessory.Value(session.plan("new.shift")),
                onClick = { if (begin == null) words.open(row) else begin(row.key) })
        }
    }
}

/** Shifts day by day: the day chosen in a month, or every day of a list that has one. */
@Composable
internal fun ShiftDays(
    session: PageSession, clock: PlanClock, range: PlanRange, entries: List<PlanEntry>, people: List<JSONObject>,
    warnings: Map<String, String>, begin: (() -> Unit)?,
) {
    val days = if (range.view == "month") listOf(range.shown) else range.days.filter { entriesOn(entries, it).isNotEmpty() }
    days.forEach { day ->
        val on = entriesOn(entries, day)
        NessieSection(title = clock.long(day)) {
            on.forEach { entry -> PlanRow(session, clock, entry, day, people, warnings[entry.id]) { session.open(it.address!!) } }
            if (on.isEmpty()) NessieListRow(session.plan("shifts.noneOnDay"),
                leading = NessieRowLeading.Icon(if (begin == null) NessieIconName.Calendar else NessieIconName.Plus),
                accessory = begin?.let { NessieRowAccessory.Value(session.plan("new.shift")) }, onClick = begin)
        }
    }
}

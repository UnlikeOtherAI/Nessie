package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import java.util.Calendar
import java.util.Date
import works.nessie.ui.*

/**
 * The weeks one day is chosen from, each day saying what is on it. A week has
 * none chosen: any of them opens, and so does any day of a month that is a door
 * to its days.
 */
@Composable
internal fun PlanDayChoice(
    clock: PlanClock, range: PlanRange, now: Date, entries: List<PlanEntry>, tone: (PlanEntry) -> NessieTone = ::planTone,
    isDoor: Boolean = false, choose: (Date) -> Unit,
) {
    val days = range.weeks
    val today = planDayKey(now)
    val shown = planDayKey(range.shown)
    NessieDayGrid(days.take(7).map(clock::weekday), days.map { day ->
        val on = entriesOn(entries, day)
        NessieDay(Calendar.getInstance().also { it.time = day }.get(Calendar.DAY_OF_MONTH).toString(),
            (listOf(clock.long(day)) + on.map { it.title }).joinToString(", "), on.map { NessieDayMark(it.title, tone(it)) },
            isToday = planDayKey(day) == today, isMuted = range.view == "month" && (day < range.first || day >= range.end))
    }, days.indexOfFirst { planDayKey(it) == shown }.takeIf { it >= 0 && range.isChosen && !isDoor }, { choose(days[it]) },
        Modifier.padding(horizontal = NessieSpace.s16))
}

/** One line of a plan: whose or what it is, the hours worked in it, and what is on it. */
internal class PlanLane(
    val label: String, val detail: String?, val axis: PlanAxis,
    /** Null for a line that says nothing of working hours. */
    val working: List<CalendarInterval>?,
    val entries: List<PlanEntry>, val openLabel: (() -> Unit)? = null,
)

/**
 * Lines of a plan over the same hours, or over the same days. Everything on
 * them opens. [now] is left out where the lines are not the same day.
 */
@Composable
internal fun PlanLanes(
    clock: PlanClock, lanes: List<PlanLane>, now: Date?, tone: (PlanEntry) -> NessieTone = ::planTone,
    open: (PlanEntry) -> Unit,
) {
    val axis = lanes.firstOrNull()?.axis ?: return
    NessieCalendarGrid(axis.marks.map {
        NessieCalendarTick(axis.at(it), if (axis.days.size == 1) clock.time(it) else clock.weekday(it))
    }, lanes.map { lane ->
        fun span(start: Date, end: Date) = NessieCalendarSpan(lane.axis.at(start), lane.axis.at(end))
        NessieCalendarLane(lane.label, lane.detail.orEmpty(),
            lane.working?.map { span(it.start, it.end) } ?: listOf(NessieCalendarSpan(0.0, 1.0)),
            lane.entries.map { entry ->
                NessieCalendarBlock(span(entry.start, entry.end),
                    "${entry.title}, ${clock.on(entry, lane.axis.days.singleOrNull())}", tone(entry),
                    if (entry.address != null || entry.connected != null) ({ open(entry) }) else null)
            }, lane.openLabel)
    }, Modifier.padding(horizontal = NessieSpace.s16), now = now?.takeIf(axis::holds)?.let(axis::at))
}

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
    session: PageSession, clock: PlanClock, range: PlanRange, now: Date, entries: List<PlanEntry>,
    tone: (PlanEntry) -> NessieTone = ::planTone, isDoor: Boolean = false, choose: (Date) -> Unit,
) {
    val days = range.weeks
    val today = planDayKey(now)
    val shown = planDayKey(range.shown)
    NessieDayGrid(days.take(7).map(clock::weekday), days.map { day ->
        val on = plannedWork(entriesOn(entries, day))
        NessieDay(Calendar.getInstance().also { it.time = day }.get(Calendar.DAY_OF_MONTH).toString(),
            (listOf(clock.long(day)) + on.map(session::planBlockTitle)).joinToString(", "),
            on.map { NessieDayMark(session.planBlockTitle(it), tone(it)) },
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
 * them opens. With the room of a tablet, the days are a board: each block takes
 * its day whole and says what it is. [now] is left out where the lines are not
 * the same day.
 */
@Composable
internal fun PlanLanes(
    session: PageSession, clock: PlanClock, lanes: List<PlanLane>, now: Date?,
    tone: (PlanEntry) -> NessieTone = ::planTone, open: (PlanEntry) -> Unit,
) {
    val axis = lanes.firstOrNull()?.axis ?: return
    val isWide = wideScreen()
    NessieCalendarGrid(axis.marks.map {
        NessieCalendarTick(axis.at(it), if (axis.days.size == 1) clock.time(it) else clock.weekday(it))
    }, lanes.map { lane ->
        val day = lane.axis.days.singleOrNull()
        fun span(start: Date, end: Date) =
            if (day == null && isWide) lane.axis.cells(start, end).let { NessieCalendarSpan(it.start, it.endInclusive) }
            else NessieCalendarSpan(lane.axis.at(start), lane.axis.at(end))
        NessieCalendarLane(lane.label, lane.detail.orEmpty(),
            lane.working?.map { span(it.start, it.end) } ?: listOf(NessieCalendarSpan(0.0, 1.0)),
            lane.entries.map { entry ->
                NessieCalendarBlock(span(entry.start, entry.end),
                    "${entry.event?.let(session::planTitle) ?: entry.title}, ${clock.on(entry, day)}", tone(entry),
                    session.planBlockTitle(entry).takeIf { day != null || isWide },
                    clock.on(entry, day ?: startOfPlanDay(entry.start)),
                    if (entry.address != null || entry.connected != null) ({ open(entry) }) else null)
            }, lane.openLabel)
    }, Modifier.padding(horizontal = NessieSpace.s16), now = now?.takeIf(axis::holds)?.let(axis::at))
}

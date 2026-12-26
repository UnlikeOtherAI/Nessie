package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import java.util.Calendar
import java.util.Date
import works.nessie.family.ui.*
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieTheme

private const val MINUTE_MS = 60_000L

/** The time, a minute at a time: what is over, what comes next and the line on today move with it. */
@Composable
internal fun familyClock(): State<Date> = produceState(Date()) {
    while (true) {
        delay(MINUTE_MS - System.currentTimeMillis() % MINUTE_MS)
        value = Date()
    }
}

/**
 * The days against the clock (`admin/src/family/calendar/HoursView.tsx`): one on a phone, seven
 * beside each other on a tablet. What has no time, a whole day or a job, stands above the hours
 * under "To do". Two things at once for one person are said in a sentence first, then drawn side by
 * side. A press on an empty day adds to it. Kept in step with `ios/Family/FamilyWeekHours.swift`.
 *
 * `who` leaves only one person's clashes; `child` speaks to the reader as a child is spoken to;
 * `marked` is the entry just added; `wide` is the day in hand, drawn wider than the others.
 */
@Composable
internal fun FamilyWeekHours(
    session: PageSession, days: List<FamilyWeekDay>, faces: Map<String, FamilyFace>, who: String?, child: Boolean,
    today: Date, marked: String?, wide: String, add: (Date) -> Unit, open: (FamilyWeekEntry) -> Unit,
) {
    val locale = session.copy.locale
    val now by familyClock()

    fun block(entry: FamilyWeekEntry, day: Date): FamHourEntry {
        val words = FamilyEntryWords(session, entry, faces, marked = entry.id == marked)
        val onShelf = entry.allDay || entry.kind == FamilyEntryKind.Item
        return FamHourEntry(
            entry.id, words.title, words.colour, words.label, time = if (entry.allDay) null else words.time,
            start = if (onShelf) 0 else minutes(entry.start, day), end = if (onShelf) 0 else minutes(entry.end, day),
            isJob = entry.kind == FamilyEntryKind.Item, isDone = entry.done,
            isOver = !onShelf && !entry.end.after(now), isClash = entry.clash, isMarked = entry.id == marked,
            onClick = if (entry.opens) ({ open(entry) }) else null,
        )
    }

    fun drawn(day: FamilyWeekDay): FamHoursDay {
        val (shelf, timed) = day.entries.partition { it.allDay || it.kind == FamilyEntryKind.Item }
        return FamHoursDay(
            day.id, FamilyDay.weekday(day.date, locale), FamilyDay.dayNumber(day.date, locale),
            isToday = day.date == today, shelf = shelf.map { block(it, day.date) },
            entries = timed.map { block(it, day.date) },
            addLabel = session.fam("calendar.addTo", "day" to FamilyDay.longDay(day.date, locale)),
            onAdd = { add(day.date) },
        )
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(FamSpace.inner)) {
        for (day in days) {
            val ahead = day.entries.filter { it.end.after(now) }
            for (line in FamilyClashWords.sentences(session, ahead, who, faces, child)) {
                FamNotice(
                    line, note = if (days.size > 1) FamilyDay.longDay(day.date, locale) else null,
                    icon = NessieIconName.Warning, tone = FamNoticeTone.Alert)
            }
        }
        if (days.size == 1 && days[0].entries.isEmpty()) FamQuiet(session.fam("calendar.nothingOn"))
        FamHours(
            days.map(::drawn), shelfLabel = session.fam("calendar.item.toDo"), now = minutes(now, today),
            earlierLabel = { session.fam("calendar.earlierHours", "number" to it.toString()) },
            hourLabel = { FamilyDay.hour(hour(it), locale) }, wide = wide,
        )
    }
}

private fun hour(value: Int): Date = FamilyDay.calendar().apply {
    set(Calendar.HOUR_OF_DAY, value)
    set(Calendar.MINUTE, 0)
}.time

/** Minutes from a day's midnight, below nought and past 24 hours for what crosses it. */
private fun minutes(date: Date, day: Date): Int {
    val clock = FamilyDay.calendar(date)
    return FamilyDay.daysBetween(day, date) * FamHourMath.DAY + clock.get(Calendar.HOUR_OF_DAY) * 60 +
        clock.get(Calendar.MINUTE)
}

/**
 * Moving through the days (`admin/src/family/calendar/WeekStrip.tsx`): the dates shown, which open
 * the month to jump far ahead, arrows for seven days, and "Today" to come back. On a phone the
 * seven days stand below, each with a dot for everybody who has something that day. `chosen` is the
 * day shown, null where the whole week is; `backToToday` is null while the days are already today's.
 */
@Composable
internal fun FamilyWeekStrip(
    session: PageSession, days: List<FamilyWeekDay>, faces: Map<String, FamilyFace>, today: Date, chosen: String?,
    choose: (String) -> Unit, moveBy: (Int) -> Unit, jump: (Date) -> Unit, backToToday: (() -> Unit)?,
) {
    val locale = session.copy.locale
    val range = session.fam(
        "calendar.range", "start" to FamilyDay.dayAndMonth(days.first().date, locale),
        "end" to FamilyDay.dayAndMonth(days.last().date, locale),
    )
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(FamSpace.small)) {
        Row(
            Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(FamSpace.tight),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(Modifier.weight(1f)) {
                FamDateJump(
                    range, session.fam("calendar.jumpFrom", "range" to range), days.first().date, jump, locale = locale)
            }
            if (backToToday != null) {
                FamButton(session.fam("calendar.today"), backToToday, tone = FamButtonTone.Quiet, isCompact = true)
            }
            FamRoundButton(NessieIconName.ChevronLeft, session.fam("calendar.earlier"), { moveBy(-7) })
            FamRoundButton(NessieIconName.ChevronRight, session.fam("calendar.later"), { moveBy(7) })
        }
        if (chosen != null) {
            FamDayStrip(
                days.map { day ->
                    FamDay(
                        day.id, FamilyDay.weekday(day.date, locale), FamilyDay.dayNumber(day.date, locale),
                        FamilyDay.longDay(day.date, locale), isToday = day.date == today, colours = day.colours(faces))
                },
                chosen, choose,
            )
        }
    }
}

/** Whose colours a day shows: everybody with something that day, once each. */
private fun FamilyWeekDay.colours(faces: Map<String, FamilyFace>): List<FamPersonColour> =
    entries.flatMap { it.named.ifEmpty { listOf("") } }.distinct().map { faces[it]?.colour ?: FamPersonColour.Family }

private const val EVERYONE = "everyone"

/**
 * Whose week the screen shows: everyone, or one person, with a dot in their colour. One person's
 * week keeps the whole family's entries. The choice is never remembered, so the screen always opens
 * on everyone and a forgotten choice cannot make a busy week look free.
 */
@Composable
internal fun FamilyWhoseWeek(
    session: PageSession, people: List<FamilyFace>, chosen: String?, choose: (String?) -> Unit,
) = FamChoiceChips(
    listOf(FamChip(EVERYONE, session.fam("calendar.whose.everyone"))) +
        people.map { FamChip(it.id, it.said, it.colour) },
    chosen ?: EVERYONE, { choose(it.takeIf { id -> id != EVERYONE }) }, margin = NessieTheme.look.margin,
)

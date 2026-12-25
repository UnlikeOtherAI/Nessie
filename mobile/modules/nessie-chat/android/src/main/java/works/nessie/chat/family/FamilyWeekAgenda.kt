package works.nessie.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import java.util.Date
import works.nessie.ui.*

/** What the agenda is drawn from, and what its presses do. */
internal class FamilyAgendaScope(
    val session: PageSession,
    val faces: Map<String, FamilyFace>,
    /** Only this person's clashes, when the screen shows one person's week. */
    val who: String?,
    /** A child's screen: the reader is spoken to as a child is. */
    val child: Boolean,
    val today: Date,
    /** The entry just added, drawn marked. */
    val marked: String?,
    /** Where each group of days is in the list, so the strip can take the reader to it. */
    val anchors: MutableMap<String, BringIntoViewRequester>,
    val add: (Date) -> Unit,
    val open: (FamilyWeekEntry) -> Unit,
)

/**
 * The seven days as one list: Today and Tomorrow always with a heading, every later day that has
 * something, and each run of empty later days as one line whose days can be pressed to add to. A
 * clash is said in words above the entries it concerns. A tablet lays the days side by side, in
 * `columns`.
 */
@Composable
internal fun FamilyWeekAgenda(scope: FamilyAgendaScope, groups: List<FamilyDayGroup>, columns: Int) {
    if (columns < 2) {
        groups.forEach { group -> key(group.id) { FamilyDayBlock(scope, group) } }
        return
    }
    groups.chunked(columns).forEach { row ->
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            row.forEach { group -> key(group.id) { Box(Modifier.weight(1f)) { FamilyDayBlock(scope, group) } } }
            repeat(columns - row.size) { Box(Modifier.weight(1f)) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FamilyDayBlock(scope: FamilyAgendaScope, group: FamilyDayGroup) {
    val anchor = remember { BringIntoViewRequester() }
    DisposableEffect(group.id) {
        scope.anchors[group.id] = anchor
        onDispose { scope.anchors.remove(group.id, anchor) }
    }
    Column(
        Modifier.fillMaxWidth().bringIntoViewRequester(anchor),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
    ) {
        when (group) {
            is FamilyDayGroup.Day -> FamilyDaySection(scope, group.day)
            is FamilyDayGroup.Quiet -> FamilyQuietDays(scope, group.days)
        }
    }
}

@Composable
private fun FamilyDaySection(scope: FamilyAgendaScope, day: FamilyWeekDay) {
    val session = scope.session
    val date = FamilyDay.longDay(day.date, session.copy.locale)
    val moment = when (day.date) {
        scope.today -> session.fam("calendar.today")
        FamilyDay.adding(1, scope.today) -> session.fam("calendar.tomorrow")
        else -> null
    }
    NessieSectionHeader(
        if (moment == null) date else session.fam("calendar.dayHeading", "when" to moment, "date" to date),
        trailing = {
            NessieIconButton(
                NessieIconName.Plus, session.fam("calendar.addTo", "day" to date), { scope.add(day.date) },
                variant = NessieIconButtonVariant.Tinted, size = NessieButtonSize.Compact,
            )
        },
    )
    if (day.entries.isNotEmpty()) FamilyDayPeople(scope, day)
    scope.clashLines(day).forEach { line ->
        key(line) { NessiePageMargin { NessieNotice(line, tone = NessieTone.Warning) } }
    }
    NessieSection {
        if (day.entries.isEmpty()) {
            NessieRowLayout { NessieText(session.fam("calendar.nothingOn"), color = NessieColorRole.InkMuted) }
        } else {
            day.entries.forEach { entry ->
                key(entry.id) {
                    FamilyCalendarEntryRow(
                        session, entry, scope.faces, marked = entry.id == scope.marked,
                        open = if (entry.opens) ({ scope.open(entry) }) else null,
                    )
                }
            }
        }
    }
}

/** Who has something on the day, each by their colour and name, four at most and then "+". */
@Composable
private fun FamilyDayPeople(scope: FamilyAgendaScope, day: FamilyWeekDay) {
    val session = scope.session
    val people = day.entries.flatMap { entry -> entry.named.ifEmpty { listOf(null) } }.distinct()
        .filter { it == null || scope.faces[it] != null }
    NessieChipStrip {
        people.take(4).forEach { id ->
            val person = id?.let { scope.faces[it] }
            key(id) {
                Row(
                    Modifier.semantics(mergeDescendants = true) { },
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    FamilyColourDots(listOf(person?.colour))
                    NessieText(
                        person?.said ?: session.fam("calendar.entry.everyone"), role = NessieTextRole.Footnote,
                        color = NessieColorRole.InkMuted)
                }
            }
        }
        if (people.size > 4) NessieText("+", role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    }
}

/** Later days with nothing on, in one line; pressing a day adds to it. */
@Composable
private fun FamilyQuietDays(scope: FamilyAgendaScope, days: List<FamilyWeekDay>) {
    val session = scope.session
    val locale = session.copy.locale
    NessieSectionHeader(session.fam("calendar.quiet.label"))
    NessieChipStrip {
        days.forEach { day ->
            val label = session.fam("calendar.addTo", "day" to FamilyDay.longDay(day.date, locale))
            key(day.id) {
                NessieChip(
                    FamilyDay.weekdayAndDay(day.date, locale), Modifier.semantics { contentDescription = label },
                    icon = NessieIconName.Plus, onClick = { scope.add(day.date) },
                )
            }
        }
    }
}

/**
 * What an entry is called in a sentence; null for a busy block, whose owner shows the family only
 * that they are busy.
 */
private fun FamilyAgendaScope.said(entry: FamilyWeekEntry): String? =
    if (entry.isBusy) null else entry.title.orEmpty().ifEmpty { session.fam("calendar.untitled") }

private fun FamilyAgendaScope.clashLine(clash: FamilyClash): String? {
    val first = said(clash.first)
    val second = said(clash.second)
    if (first == null && second == null) return null
    val locale = session.copy.locale
    val person = faces[clash.userId]
    val you = person?.isSelf == true
    val range = arrayOf<Pair<String, Any?>>(
        "start" to FamilyDay.time(clash.start, locale), "end" to FamilyDay.time(clash.end, locale),
        "name" to FamilyWeek.firstName(person?.name.orEmpty()),
    )
    if (first != null && second != null) {
        val own = if (child) "calendar.clashLineYouChild" else "calendar.clashLineYou"
        return session.fam(if (you) own else "calendar.clashLine", "first" to first, "second" to second, *range)
    }
    val own = if (child) "calendar.clashBusyYouChild" else "calendar.clashBusyYou"
    return session.fam(if (you) own else "calendar.clashBusy", "title" to (first ?: second), *range)
}

/** Each clash of the day once, in the words a person would use, earliest first. */
private fun FamilyAgendaScope.clashLines(day: FamilyWeekDay): List<String> =
    FamilyWeek.clashes(day.entries).filter { who == null || it.userId == who }.mapNotNull { clashLine(it) }.distinct()

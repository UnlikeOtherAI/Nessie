package works.nessie.chat

import androidx.compose.runtime.Composable
import java.util.Date
import works.nessie.family.ui.FamEntry
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSheet
import works.nessie.ui.NessieValueRow

/**
 * One entry as a row of an agenda: when, in whose colour, what, where, and who it is for. `soon` is
 * "in 20 min", on the next one; `clash` is what it stands against, in words.
 */
@Composable
internal fun FamilyCalendarEntryRow(
    session: PageSession, entry: FamilyWeekEntry, faces: Map<String, FamilyFace>, now: Date, soon: String?,
    clash: String?, open: (() -> Unit)?,
) {
    val words = FamilyEntryWords(session, entry, faces)
    FamEntry(
        words.title, words.start, words.colour, words.people,
        label = listOfNotNull(words.label, soon).joinToString(", "), end = words.end, place = entry.location,
        soon = soon, clash = clash,
        isOver = !entry.allDay && entry.kind != FamilyEntryKind.Item && !entry.end.after(now), isDone = entry.done,
        onClick = open,
    )
}

/**
 * Something on a person's own connected calendar, opened: what, when, where and whose. It is read
 * here and changed where it lives, so the sheet says whose calendar that is and no more.
 */
@Composable
internal fun FamilyEventFactsSheet(session: PageSession, entry: FamilyWeekEntry, owner: String?, onClose: () -> Unit) {
    val locale = session.copy.locale
    val day = FamilyDay.longDay(entry.start, locale)
    val time = if (entry.allDay) session.fam("calendar.facts.allDay", "day" to day)
        else session.fam("calendar.facts.timed", "day" to day, "start" to FamilyDay.time(entry.start, locale),
            "end" to FamilyDay.time(entry.end, locale))
    NessieSheet(
        entry.title.orEmpty().ifEmpty { session.fam("calendar.untitled") }, isPresented = true, onClose = onClose,
    ) {
        NessieSection(
            footer = owner?.let { session.fam("calendar.facts.lives", "name" to it) }
                ?: session.fam("calendar.facts.livesElsewhere"),
        ) {
            NessieValueRow(session.fam("calendar.facts.when"), time)
            if (entry.location.isNotEmpty()) NessieValueRow(session.fam("calendar.entry.where"), entry.location)
        }
    }
}

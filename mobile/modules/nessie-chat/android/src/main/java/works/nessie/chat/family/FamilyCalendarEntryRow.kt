package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/**
 * A person of the family as the calendar says them. `name` is the whole name, which decides the
 * avatar; `said` is "You" for the reader and the first name for anybody else.
 */
internal data class FamilyFace(
    val id: String, val name: String, val said: String, val isSelf: Boolean,
    /** Their colour, the same on every device. */
    val colour: String,
)

/** Everybody in the family, in the roster's order. */
internal fun PageSession.familyFaces(week: JSONObject): List<FamilyFace> {
    val roster = FamilyWeek.roster(week)
    val colours = FamilyColour.byId(roster)
    return roster.map { person ->
        val id = person.text("userId")
        val name = person.text("displayName")
        val own = person.optBoolean("self")
        val said = if (own) fam("calendar.people.you") else FamilyWeek.firstName(name)
        FamilyFace(id, name, said, own, colours[id].orEmpty())
    }
}

/**
 * One entry in a day: the time, what it is, where, and who it is for. Something from a person's
 * own connected calendar says whose calendar that is; a busy block says only "Busy"; a dated item
 * from the family's lists shows whether it is done. `marked` is the entry just added, so the eye
 * finds it. `open` is null for the ones nothing opens: a busy block, a dated to-do.
 */
@Composable
internal fun FamilyCalendarEntryRow(
    session: PageSession, entry: FamilyWeekEntry, faces: Map<String, FamilyFace>, marked: Boolean,
    open: (() -> Unit)?,
) {
    val locale = session.copy.locale
    val people = entry.named.mapNotNull { faces[it] }
    val title = if (entry.isBusy) session.fam("calendar.busy")
        else entry.title.orEmpty().ifEmpty { session.fam("calendar.untitled") }
    val time = when {
        entry.allDay -> session.fam("calendar.allDay")
        entry.kind == FamilyEntryKind.Item || entry.start == entry.end -> FamilyDay.time(entry.start, locale)
        else -> session.fam("calendar.timeRange", "start" to FamilyDay.time(entry.start, locale),
            "end" to FamilyDay.time(entry.end, locale))
    }
    val owner = if (people.isEmpty()) session.fam("calendar.wholeFamily") else session.famList(people.map { it.said })
    // Whose calendar it lives on, for an entry that is read here and changed there.
    val source = people.firstOrNull()?.takeIf { entry.kind == FamilyEntryKind.Event }?.let {
        if (it.isSelf) session.fam("calendar.source.yours")
        else session.fam("calendar.source.theirs", "name" to it.said)
    }
    FamilyColourMarked(if (entry.named.isEmpty()) listOf(null) else people.map { it.colour }) {
        NessieListRow(
            title,
            // The source line already names the owner of somebody's own calendar.
            subtitle = familyDetails(time, entry.location, source ?: owner),
            leading = when {
                entry.kind == FamilyEntryKind.Item -> NessieRowLeading.Icon(
                    if (entry.done) NessieIconName.CheckCircle else NessieIconName.Checklist,
                    if (entry.done) NessieTone.Success else NessieTone.Neutral,
                )
                people.size == 1 -> NessieRowLeading.Avatar(people[0].name)
                else -> NessieRowLeading.Avatar(owner, icon = NessieIconName.Users)
            },
            accessory = when {
                marked -> NessieRowAccessory.Pill(session.fam("calendar.entry.justAdded"), NessieTone.Success)
                entry.clash -> NessieRowAccessory.Pill(session.fam("calendar.clash"), NessieTone.Warning)
                open == null -> null
                else -> NessieRowAccessory.Chevron
            },
            onClick = open,
        )
    }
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

package works.nessie.chat

import org.json.JSONObject
import works.nessie.family.ui.FamPerson
import works.nessie.family.ui.FamPersonColour

/**
 * A person of the family as the calendar says them. `name` is the whole name; `said` is "You" for
 * the reader and the first name for anybody else.
 */
internal data class FamilyFace(
    val id: String, val name: String, val said: String, val isSelf: Boolean, val colour: FamPersonColour,
) {
    val person: FamPerson get() = FamPerson(id, name, colour)
}

/** Everybody in the family, in the roster's order. */
internal fun PageSession.familyFaces(week: JSONObject): List<FamilyFace> {
    val roster = FamilyWeek.roster(week)
    val colours = FamilyColours.of(roster)
    return roster.map { person ->
        val id = person.text("userId")
        val name = person.text("displayName")
        val own = person.optBoolean("self")
        FamilyFace(
            id, name, if (own) fam("calendar.people.you") else FamilyWeek.firstName(name), own,
            colours[id] ?: FamPersonColour.Family)
    }
}

/** The family as one, on what is everybody's. */
internal fun PageSession.wholeFamily() =
    FamPerson("family", fam("calendar.wholeFamily"), FamPersonColour.Family, isFamily = true)

/**
 * What an entry is called in a sentence; null for a busy block, whose owner shows the family only
 * that they are busy.
 */
internal fun PageSession.saidEntry(entry: FamilyWeekEntry): String? =
    if (entry.isBusy) null else entry.title.orEmpty().ifEmpty { fam("calendar.untitled") }

/**
 * What a calendar entry says, wherever it is drawn: its times, its title, and the whole of it as
 * one line for TalkBack (`admin/src/family/calendar/useEntryWords.ts`). An entry from somebody's
 * own connected calendar says whose it is, and a busy block only "Busy". `marked` was just added.
 */
internal class FamilyEntryWords(
    session: PageSession, entry: FamilyWeekEntry, faces: Map<String, FamilyFace>, marked: Boolean = false,
) {
    val start: String
    val end: String?
    val title: String = session.saidEntry(entry) ?: session.fam("calendar.busy")
    val label: String

    /** "17:00-17:30", or the start alone. */
    val time: String

    /** The people it is for, or the family as one when it is everyone's. */
    val people: List<FamPerson>

    /** An entry is drawn in its person's colour; one for several people or everyone in the family's. */
    val colour: FamPersonColour

    init {
        val locale = session.copy.locale
        val moment = entry.kind == FamilyEntryKind.Item || entry.start == entry.end
        val named = entry.named.mapNotNull { faces[it] }
        start = if (entry.allDay) session.fam("calendar.allDay") else FamilyDay.time(entry.start, locale)
        end = if (entry.allDay || moment) null else FamilyDay.time(entry.end, locale)
        time = end?.let { session.fam("calendar.timeRange", "start" to start, "end" to it) } ?: start
        people = named.map { it.person }.ifEmpty { listOf(session.wholeFamily()) }
        colour = named.singleOrNull()?.colour ?: FamPersonColour.Family
        val owner = if (named.isEmpty()) session.fam("calendar.wholeFamily") else session.famList(named.map { it.said })
        val source = named.firstOrNull()?.takeIf { entry.kind == FamilyEntryKind.Event }?.let {
            if (it.isSelf) session.fam("calendar.source.yours")
            else session.fam("calendar.source.theirs", "name" to it.said)
        }
        val state = if (entry.kind != FamilyEntryKind.Item) null
            else session.fam(if (entry.done) "calendar.item.done" else "calendar.item.toDo")
        label = listOfNotNull(
            if (marked) session.fam("calendar.entry.justAdded") else null, time, title, entry.location, owner, source,
            state, if (entry.clash) session.fam("calendar.clash") else null,
        ).filter(String::isNotEmpty).joinToString(", ")
    }
}

/**
 * Two things at once for one person, in the words a person would use
 * (`admin/src/family/calendar/clash-words.ts`).
 */
internal object FamilyClashWords {
    private fun line(
        session: PageSession, clash: FamilyClash, faces: Map<String, FamilyFace>, child: Boolean,
    ): String? {
        val first = session.saidEntry(clash.first)
        val second = session.saidEntry(clash.second)
        if (first == null && second == null) return null
        val locale = session.copy.locale
        val person = faces[clash.userId]
        val you = person?.isSelf == true
        val values = arrayOf<Pair<String, Any?>>(
            "start" to FamilyDay.time(clash.start, locale), "end" to FamilyDay.time(clash.end, locale),
            "name" to FamilyWeek.firstName(person?.name.orEmpty()),
        )
        if (first != null && second != null) {
            val own = if (child) "calendar.clashLineYouChild" else "calendar.clashLineYou"
            return session.fam(if (you) own else "calendar.clashLine", "first" to first, "second" to second, *values)
        }
        val own = if (child) "calendar.clashBusyYouChild" else "calendar.clashBusyYou"
        return session.fam(if (you) own else "calendar.clashBusy", "title" to (first ?: second), *values)
    }

    /** Each clash once, earliest first; of one person's when `who` is given. */
    fun sentences(
        session: PageSession, entries: List<FamilyWeekEntry>, who: String?, faces: Map<String, FamilyFace>,
        child: Boolean,
    ): List<String> = FamilyWeek.clashes(entries).filter { who == null || it.userId == who }
        .mapNotNull { line(session, it, faces, child) }.distinct()

    /** "Overlaps Football", for the row of an entry that clashes. */
    fun against(session: PageSession, entry: FamilyWeekEntry, entries: List<FamilyWeekEntry>): String? {
        if (!entry.clash) return null
        val clash = FamilyWeek.clashes(entries).firstOrNull { it.first.id == entry.id || it.second.id == entry.id }
        val other = clash?.let { session.saidEntry(if (it.first.id == entry.id) it.second else it.first) }
        return if (other == null) session.fam("calendar.clash") else session.fam("calendar.overlaps", "title" to other)
    }
}

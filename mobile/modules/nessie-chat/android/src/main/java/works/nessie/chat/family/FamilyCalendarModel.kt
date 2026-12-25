package works.nessie.chat

import org.json.JSONObject
import java.util.Calendar
import java.util.Date

/**
 * `Event`: on a person's connected calendar. `Entry`: on a calendar kept in Nessie, which the
 * family adds to and changes here. `Item`: a dated to-do.
 */
internal enum class FamilyEntryKind { Event, Entry, Item }

/** One thing on the family's week (`admin/src/family/calendar/week.ts`). */
internal data class FamilyWeekEntry(
    val id: String,
    val kind: FamilyEntryKind,
    /** The one person it belongs to; null when it is for several people or the whole family. */
    val userId: String?,
    /** Everyone it is for, when that is more than one person and not the whole family. */
    val people: List<String>,
    val allDay: Boolean,
    /** Instants for a timed entry; the day's own bounds for an all-day one. */
    val start: Date,
    val end: Date,
    /** Null for a busy block: the reader may know only the time. */
    val title: String?,
    val location: String,
    val done: Boolean,
    /** The entry as its calendar holds it, for opening and changing it. */
    val calendar: JSONObject? = null,
    val event: JSONObject? = null,
    /** Overlaps another timed entry of a person it is for. */
    val clash: Boolean = false,
) {
    /** Whether pressing it shows more than its row already says. */
    val opens: Boolean get() = kind == FamilyEntryKind.Entry || (kind == FamilyEntryKind.Event && title != null)

    /** A busy block: its owner shows the family only that they are busy. */
    val isBusy: Boolean get() = kind == FamilyEntryKind.Event && title == null

    /** The people it names; none when it is the whole family's. */
    val named: List<String> get() = userId?.let(::listOf) ?: people

    /** Whether it is for this person: theirs alone, one of several, or the whole family's. */
    fun isFor(person: String): Boolean =
        userId == person || (userId == null && (people.isEmpty() || person in people))
}

/** Two timed entries at once for the same person. A to-do and a whole day never clash. */
internal data class FamilyClash(
    val userId: String, val first: FamilyWeekEntry, val second: FamilyWeekEntry, val start: Date, val end: Date,
)

internal data class FamilyWeekDay(val date: Date, val entries: List<FamilyWeekEntry>) {
    val id: String = FamilyDay.key(date)

    /** One person's day: what is theirs, what they share, and the whole family's. Null is everyone's. */
    fun shownFor(person: String?): FamilyWeekDay =
        if (person == null) this else copy(entries = entries.filter { it.isFor(person) })
}

/**
 * The days as the list draws them: a day with something stands alone, and so does one that is
 * always open (today and tomorrow, so an empty one still says so). A run of later days with
 * nothing on is one quiet line.
 */
internal sealed interface FamilyDayGroup {
    val id: String

    /** Whether a day (`YYYY-MM-DD`) is drawn in this group. */
    fun holds(key: String): Boolean

    data class Day(val day: FamilyWeekDay) : FamilyDayGroup {
        override val id: String get() = day.id
        override fun holds(key: String) = day.id == key
    }

    data class Quiet(val days: List<FamilyWeekDay>) : FamilyDayGroup {
        override val id: String get() = "quiet:" + days.firstOrNull()?.id.orEmpty()
        override fun holds(key: String) = days.any { it.id == key }
    }
}

/** The part of the day an instant falls in, as a young child is told it: a sun or a moon. */
internal enum class FamilyDayPart {
    Morning, Afternoon, Evening, Night;

    val isDaylight: Boolean get() = this == Morning || this == Afternoon

    companion object {
        fun of(date: Date): FamilyDayPart = when (FamilyDay.calendar(date).get(Calendar.HOUR_OF_DAY)) {
            in 5..11 -> Morning
            in 12..16 -> Afternoon
            in 17..19 -> Evening
            else -> Night
        }
    }
}

/** One card of a young child's day, and where it stands: all day, on now, next, or later. */
internal data class FamilyYoungMoment(val entry: FamilyWeekEntry, val stage: Stage) {
    enum class Stage { AllDay, Now, Next, Later }
}

/**
 * The family's days laid out for drawing: which entries fall on which local day, which of a
 * person's timed entries overlap, and what the days on screen do and do not cover.
 */
internal object FamilyWeek {
    /** The local midnight of an all-day event's date (`YYYY-MM-DD…`). */
    private fun localDate(value: String): Date? = FamilyDay.dateOf(value.take(10))

    private fun endOf(start: Date, rawEnd: Date, allDay: Boolean): Date =
        if (rawEnd.after(start)) rawEnd else Date(start.time + if (allDay) FamilyDay.DAY_MS else 0)

    private fun eventEntries(person: JSONObject): List<FamilyWeekEntry> = person.rows("events").mapNotNull { event ->
        val allDay = event.optBoolean("allDay")
        fun read(name: String) = if (allDay) localDate(event.text(name)) else FamilyDay.instant(event.text(name))
        val start = read("start") ?: return@mapNotNull null
        val rawEnd = read("end") ?: return@mapNotNull null
        FamilyWeekEntry(
            id = person.text("userId") + ":" + event.id, kind = FamilyEntryKind.Event,
            userId = person.text("userId"), people = emptyList(), allDay = allDay, start = start,
            end = endOf(start, rawEnd, allDay), title = event.opt("title") as? String,
            location = event.text("location"), done = false,
        )
    }

    /** A person's own calendar is theirs; the family's names the people an entry is for, or everyone. */
    private fun calendarEntries(calendar: JSONObject, viewer: String?, members: Set<String>): List<FamilyWeekEntry> =
        calendar.rows("events").mapNotNull { event ->
            val start = FamilyDay.instant(event.text("start")) ?: return@mapNotNull null
            val rawEnd = FamilyDay.instant(event.text("end")) ?: return@mapNotNull null
            val allDay = event.optBoolean("allDay")
            val people = when {
                calendar.text("kind") == "person" ->
                    if (calendar.optBoolean("mine")) listOfNotNull(viewer) else emptyList()
                event.optBoolean("everyone") -> emptyList()
                else -> event.strings("attendees").filter { it in members }
            }
            FamilyWeekEntry(
                id = "entry:" + event.id, kind = FamilyEntryKind.Entry, userId = people.singleOrNull(),
                people = if (people.size > 1) people else emptyList(), allDay = allDay, start = start,
                end = endOf(start, rawEnd, allDay), title = event.text("title"), location = event.text("location"),
                done = false, calendar = calendar, event = event,
            )
        }

    /**
     * A dated item is a point in time; at local midnight it is a day's item rather than an
     * appointment at 00:00, which is how the family adds one without a time.
     */
    private fun itemEntry(item: JSONObject, members: Set<String>): FamilyWeekEntry? {
        val due = FamilyDay.instant(item.text("due")) ?: return null
        val allDay = FamilyDay.isMidnight(due)
        val dayStart = FamilyDay.startOfDay(due)
        return FamilyWeekEntry(
            id = "item:" + item.id, kind = FamilyEntryKind.Item,
            userId = item.text("assigneeUserId").takeIf { it in members }, people = emptyList(), allDay = allDay,
            start = if (allDay) dayStart else due,
            end = if (allDay) Date(dayStart.time + FamilyDay.DAY_MS) else due,
            title = item.text("title"), location = "", done = item.optBoolean("done"),
        )
    }

    private fun touches(entry: FamilyWeekEntry, dayStart: Date): Boolean {
        val dayEnd = FamilyDay.adding(1, dayStart)
        // A point-in-time item belongs to the day it is due on.
        if (entry.start == entry.end) return !entry.start.before(dayStart) && entry.start.before(dayEnd)
        return entry.start.before(dayEnd) && entry.end.after(dayStart)
    }

    /**
     * Every pair of timed entries that overlap for a person both name, earliest first. An entry
     * for the whole family names nobody, so it never clashes: it would mark every evening the
     * family spends together.
     */
    fun clashes(entries: List<FamilyWeekEntry>): List<FamilyClash> {
        val timed = entries.filter { it.kind != FamilyEntryKind.Item && !it.allDay && it.named.isNotEmpty() }
        val found = mutableListOf<FamilyClash>()
        timed.forEachIndexed { offset, first ->
            for (second in timed.drop(offset + 1)) {
                if (!first.start.before(second.end) || !second.start.before(first.end)) continue
                for (person in first.named) {
                    if (person !in second.named) continue
                    found += FamilyClash(
                        person, first, second, maxOf(first.start, second.start), minOf(first.end, second.end))
                }
            }
        }
        return found.sortedBy { it.start }
    }

    /** Everybody in the family, whoever's calendar was read: the roster, else the people read. */
    fun roster(week: JSONObject): List<JSONObject> = week.rows("roster").ifEmpty { week.rows("people") }

    /** The first word of a name: a family calls its people by it. */
    fun firstName(displayName: String): String = displayName.trim().split(Regex("\\s+")).first()

    /** `count` days from `start`, each with what falls on it, whole days first and then by time. */
    fun layout(week: JSONObject, start: Date, count: Int = 7): List<FamilyWeekDay> {
        val members = week.rows("roster") + week.rows("people")
        val memberIds = members.map { it.text("userId") }.toSet()
        val viewer = members.firstOrNull { it.optBoolean("self") }?.text("userId")
        val all = week.rows("people").flatMap(::eventEntries) +
            week.rows("calendars").flatMap { calendarEntries(it, viewer, memberIds) } +
            week.rows("items").mapNotNull { itemEntry(it, memberIds) }
        val clashing = clashes(all).flatMap { listOf(it.first.id, it.second.id) }.toSet()
        val entries = all.map { if (it.id in clashing) it.copy(clash = true) else it }
        return (0 until count).map { offset ->
            val date = FamilyDay.adding(offset, start)
            FamilyWeekDay(date, entries.filter { touches(it, date) }
                .sortedWith(compareBy<FamilyWeekEntry>({ !it.allDay }, { it.start })))
        }
    }

    fun groups(days: List<FamilyWeekDay>, alwaysOpen: Set<String>): List<FamilyDayGroup> {
        val groups = mutableListOf<FamilyDayGroup>()
        for (day in days) {
            val last = groups.lastOrNull()
            when {
                day.entries.isNotEmpty() || day.id in alwaysOpen -> groups += FamilyDayGroup.Day(day)
                last is FamilyDayGroup.Quiet -> groups[groups.lastIndex] = FamilyDayGroup.Quiet(last.days + day)
                else -> groups += FamilyDayGroup.Quiet(listOf(day))
            }
        }
        return groups
    }

    /**
     * What the days on screen cover besides the family's own calendar: the people whose connected
     * calendar is drawn, and those whose calendar could not be read. A quiet week is then never
     * mistaken for everybody's whole week.
     */
    fun coverage(week: JSONObject): Pair<List<JSONObject>, List<JSONObject>> {
        val people = week.rows("people")
        return people.filter { it.text("calendar") == "connected" } to
            people.filter { it.text("calendar") == "unavailable" }
    }

    /** The first of the seven days to show so that `day` is among them; unchanged when it already is. */
    fun rangeStart(start: Date, day: Date): Date =
        if (!day.before(start) && day.before(FamilyDay.adding(7, start))) start else day

    /**
     * A young child's day, in order: what lasts the whole day, what is on now, what is next and
     * what comes later. What is over is left out, and so is a to-do, which Home lists as a job.
     */
    fun youngMoments(entries: List<FamilyWeekEntry>, now: Date): List<FamilyYoungMoment> {
        var nextGiven = false
        return entries.filter { it.kind != FamilyEntryKind.Item }.mapNotNull { entry ->
            when {
                entry.allDay -> FamilyYoungMoment(entry, FamilyYoungMoment.Stage.AllDay)
                !entry.end.after(now) -> null
                !entry.start.after(now) -> FamilyYoungMoment(entry, FamilyYoungMoment.Stage.Now)
                nextGiven -> FamilyYoungMoment(entry, FamilyYoungMoment.Stage.Later)
                else -> FamilyYoungMoment(entry, FamilyYoungMoment.Stage.Next).also { nextGiven = true }
            }
        }
    }

    /**
     * The calendar the family adds to: the team's oldest calendar kept in Nessie that the reader
     * may change. Null until the family has one; the first entry anybody adds makes it.
     */
    fun familyCalendar(week: JSONObject): JSONObject? =
        week.rows("calendars").firstOrNull { it.text("kind") == "team" && it.optBoolean("canChange") }
}

package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Date

/** What the entry form holds, and the event it writes (`entryWriteOf` in `admin/src/family/calendar/week.ts`). */
internal data class FamilyEntryDraft(
    val title: String = "",
    val day: Date,
    val hasLastDay: Boolean = false,
    val lastDay: Date,
    /** Off for the whole day. */
    val timed: Boolean = false,
    val start: Date,
    val end: Date,
    val location: String = "",
    val notes: String = "",
    /** Empty for everyone. */
    val people: Set<String> = emptySet(),
    /**
     * Whether somebody said who it is for. A new entry starts unanswered unless the screen was
     * showing one person's week: "everyone" by default puts nobody in charge, and "me" is wrong
     * whenever a parent adds for a child.
     */
    val whoChosen: Boolean = false,
) {
    enum class Problem { Title, LastDay, Time, Who }

    /** The event the form writes, or what is wrong with it. */
    class Written(val event: JSONObject?, val problem: Problem?)

    /**
     * No time is whole days, from local midnight of the first to the midnight after the last.
     * With no last day, an end at or before the start is the next day's (a sleepover that ends in
     * the morning). A person's own calendar names nobody: its entries are that person's time.
     */
    fun write(personal: Boolean): Written {
        val name = title.trim()
        if (name.isEmpty()) return Written(null, Problem.Title)
        val last = if (hasLastDay) FamilyDay.startOfDay(lastDay) else day
        if (last.before(day)) return Written(null, Problem.LastDay)
        if (!personal && !whoChosen) return Written(null, Problem.Who)
        val body = JSONObject().put("title", name).put("away", false)
            .put("everyone", !personal && people.isEmpty())
            .put("attendees", JSONArray(if (personal) emptyList() else people.sorted()))
        location.trim().takeIf { it.isNotEmpty() }?.let { body.put("location", it) }
        notes.trim().takeIf { it.isNotEmpty() }?.let { body.put("notes", it) }
        if (!timed) {
            return Written(body.put("allDay", true).put("start", FamilyDay.iso(day))
                .put("end", FamilyDay.iso(FamilyDay.adding(1, last))), null)
        }
        val from = FamilyDay.joining(day, start)
        var until = FamilyDay.joining(last, end)
        if (!until.after(from)) {
            if (hasLastDay) return Written(null, Problem.Time)
            until = FamilyDay.adding(1, until)
        }
        return Written(
            body.put("allDay", false).put("start", FamilyDay.iso(from)).put("end", FamilyDay.iso(until)), null)
    }

    companion object {
        /** A new entry on a day: for the person whose week was showing, otherwise still to be said. */
        fun new(day: Date, person: String?): FamilyEntryDraft {
            val first = FamilyDay.startOfDay(day)
            // A time somebody would pick: the next whole hour, and an hour of it.
            val hour = FamilyDay.calendar().get(Calendar.HOUR_OF_DAY)
            val start = FamilyDay.calendar(first).apply { set(Calendar.HOUR_OF_DAY, minOf(hour + 1, 23)) }.time
            return FamilyEntryDraft(
                day = first, lastDay = first, start = start, end = Date(start.time + FamilyDay.HOUR_MS),
                people = setOfNotNull(person), whoChosen = person != null,
            )
        }

        fun of(event: JSONObject): FamilyEntryDraft {
            val first = FamilyDay.instant(event.text("start")) ?: Date()
            val last = FamilyDay.instant(event.text("end")) ?: first
            val allDay = event.optBoolean("allDay")
            val day = FamilyDay.startOfDay(first)
            // A whole day ends at the midnight after its last day.
            val lastDay = FamilyDay.startOfDay(if (allDay) Date(last.time - 1000) else last)
            return FamilyEntryDraft(
                title = event.text("title"), day = day, hasLastDay = lastDay != day, lastDay = lastDay,
                timed = !allDay, start = first, end = if (allDay) Date(first.time + FamilyDay.HOUR_MS) else last,
                location = event.text("location"), notes = event.text("notes"),
                people = if (event.optBoolean("everyone")) emptySet() else event.strings("attendees").toSet(),
                whoChosen = true,
            )
        }
    }
}

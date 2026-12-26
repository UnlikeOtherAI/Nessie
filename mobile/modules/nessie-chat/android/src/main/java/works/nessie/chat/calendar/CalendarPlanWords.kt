package works.nessie.chat

import android.icu.text.PluralRules
import org.json.JSONObject
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieTone

/** The words of Mine, Shifts and Set up. The web's `calendarPlan` namespace and this table are one text. */
internal fun PageSession.plan(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("CalendarPlan", key, *values)

/** A counted sentence, in the form the language has for that count. */
internal fun PageSession.planCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val category = PluralRules.forLocale(copy.locale).select(count.toDouble())
    val form = listOf(category, "other").firstOrNull { copy.text("CalendarPlan", "$key:$it") != "$key:$it" } ?: "other"
    return plan("$key:$form", *values).replace("%lld", count.toString())
}

/** What an event is called where only its name is told: a shift's journey is named after it, so it says which way. */
internal fun PageSession.planTitle(event: JSONObject): String {
    val title = event.text("title")
    val leg = event.text("leg")
    return if (title.isEmpty() || leg.isEmpty()) title else title + ", " + plan("travel.$leg")
}

/** The same on a block, which cuts a long name off at its end: which way comes first. */
internal fun PageSession.planBlockTitle(entry: PlanEntry): String {
    val leg = entry.event?.text("leg").orEmpty()
    return if (entry.title.isEmpty() || leg.isEmpty()) entry.title else plan("travel.$leg") + ", " + entry.title
}

/** What a person is called on the calendar: "You" for the reader. */
internal fun PageSession.planName(person: JSONObject?): String = when {
    person == null -> plan("someone")
    person.optBoolean("self") || person.text("userId") == route.user -> plan("you")
    else -> person.text("displayName").trim().ifEmpty { plan("someone") }
}

internal fun PageSession.planCalendarName(calendar: JSONObject): String = when {
    calendar.text("kind") == "person" -> plan("calendar.mine")
    // The calendar for shifts is named by what it is until somebody names it.
    else -> calendar.text("name").ifEmpty { if (calendar.optBoolean("schedule")) plan("calendar.schedule") else "" }
}

private fun dayStamp() = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false }
internal fun planDayKey(date: Date): String = dayStamp().format(date)

/** A local day, from an address or from an instant on it, at its midnight. */
internal fun planDay(raw: String?): Date =
    startOfPlanDay(raw?.let { runCatching { dayStamp().parse(it) }.getOrNull() } ?: Date())

internal fun startOfPlanDay(date: Date): Date = Calendar.getInstance().apply {
    time = date
    set(Calendar.HOUR_OF_DAY, 0)
    set(Calendar.MINUTE, 0)
    set(Calendar.SECOND, 0)
    set(Calendar.MILLISECOND, 0)
}.time

/** Days on the person's clock, so a clock change never moves something to another day. */
internal fun Date.plusPlanDays(days: Int): Date =
    Calendar.getInstance().also { it.time = this; it.add(Calendar.DATE, days) }.time

internal fun Date.atPlanHour(hour: Int): Date = Calendar.getInstance().also {
    it.time = startOfPlanDay(this)
    it.set(Calendar.HOUR_OF_DAY, hour)
}.time

/** Monday of the day's week. */
internal fun startOfPlanWeek(day: Date): Date {
    val weekday = Calendar.getInstance().also { it.time = day }.get(Calendar.DAY_OF_WEEK)
    return startOfPlanDay(day).plusPlanDays(-((weekday + 5) % 7))
}

/** Dates, times and lengths as the calendar writes them, in the reader's language. */
internal class PlanClock(private val session: PageSession) {
    private val locale = session.copy.locale
    private fun of(skeleton: String) =
        SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale)

    private val clock = DateFormat.getTimeInstance(DateFormat.SHORT, locale)
    private val shortDay = of("EEEdMMM")
    private val longDay = of("EEEEdMMMM")
    private val date = of("dMMM")
    private val weekdayName = SimpleDateFormat("EEE", locale)
    private val weekdayWhole = SimpleDateFormat("EEEE", locale)
    private val monthName = of("MMMMyyyy")
    private val stamp = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale)

    fun time(value: Date): String = clock.format(value)
    fun day(value: Date): String = shortDay.format(value)
    fun long(value: Date): String = longDay.format(value)
    fun weekday(value: Date): String = weekdayName.format(value)
    fun month(value: Date): String = monthName.format(value)
    fun date(value: Date): String = date.format(value)

    /** What the days shown are called, beside a button that says the date itself. */
    fun heading(range: PlanRange): String = when (range.view) {
        "day" -> weekdayWhole.format(range.first)
        "month" -> month(range.first)
        else -> between(date.format(range.first), date.format(range.end.plusPlanDays(-1)))
    }

    fun stamp(value: Date): String = stamp.format(value)
    fun week(first: Date): String = between(date.format(first), date.format(first.plusPlanDays(6)))
    fun between(start: String, end: String): String = session.plan("between", "start" to start, "end" to end)
    fun hours(start: Date, end: Date): String = between(time(start), time(end))

    fun duration(minutes: Int): String {
        val hours = maxOf(0, minutes) / 60
        val rest = maxOf(0, minutes) % 60
        return when {
            hours == 0 -> session.plan("duration.minutes", "minutes" to rest)
            rest == 0 -> session.plan("duration.hours", "hours" to hours)
            else -> session.plan("duration.both", "hours" to hours, "minutes" to rest)
        }
    }

    /** When something is, whole: its day, and its hours or the days it covers. */
    fun whole(start: Date, end: Date, allDay: Boolean): String {
        val last = if (allDay) end.plusPlanDays(-1) else end
        val oneDay = planDayKey(last) <= planDayKey(start)
        return when {
            allDay && oneDay -> session.plan("when.allDay", "day" to long(start))
            allDay -> between(day(start), day(last))
            oneDay -> session.plan("when.timed", "day" to long(start), "start" to time(start), "end" to time(end))
            else -> between("${day(start)} ${time(start)}", "${day(end)} ${time(end)}")
        }
    }

    /** Time off, which is kept in hours and mostly taken in days. */
    fun away(start: Date, end: Date): String = whole(start, end, allDay = listOf(start, end).all { it == it.atPlanHour(0) })

    /** What a row says of an entry on one day: the hours that are on it. With no day it says the day too. */
    fun on(entry: PlanEntry, day: Date?): String {
        val whole = session.plan(if (entry.kind == "due") "kind.due" else "allDay")
        if (day == null) return when {
            !entry.allDay -> "${day(entry.start)}, ${hours(entry.start, entry.end)}"
            entry.end > entry.start.plusPlanDays(1) -> between(day(entry.start), day(entry.end.plusPlanDays(-1)))
            else -> "${day(entry.start)}, $whole"
        }
        if (entry.allDay) return whole
        val next = day.plusPlanDays(1)
        return when {
            entry.start < day && entry.end >= next -> session.plan("allDay")
            entry.start < day -> session.plan("until", "time" to time(entry.end))
            else -> hours(entry.start, entry.end)
        }
    }
}

internal fun planIcon(kind: String): NessieIconName = when (kind) {
    "shift" -> NessieIconName.Briefcase
    "journey" -> NessieIconName.ArrowRightLeft
    "block" -> NessieIconName.Clock
    "due" -> NessieIconName.Ticket
    "off" -> NessieIconName.Sun
    else -> NessieIconName.Calendar
}

internal fun planTone(entry: PlanEntry): NessieTone = when {
    entry.unanswered || entry.away -> NessieTone.Warning
    entry.draft || entry.free || entry.done -> NessieTone.Neutral
    entry.kind == "busy" -> NessieTone.Info
    else -> NessieTone.Accent
}

/** How a team's shift is drawn: what still needs people stands out, a draft steps back. */
internal fun shiftTone(entry: PlanEntry): NessieTone = when {
    entry.away || entry.event != null && openPlaces(entry.event) > 0 -> NessieTone.Warning
    entry.draft -> NessieTone.Neutral
    else -> NessieTone.Accent
}

/** The warnings that count from when the other event ends; the rest say when it starts. */
private val AFTER_THE_OTHER = setOf("rest", "late_journey")

/** One warning about a plan, as a sentence. The server finds them; the words are the page's. */
internal fun PageSession.checkSentence(
    check: JSONObject, clock: PlanClock, people: List<JSONObject>, bookables: List<JSONObject>, event: (String) -> JSONObject?,
): String {
    val other = check.text("otherEventId").takeIf(String::isNotEmpty)?.let(event)
    val at = other?.let { calendarWireDate(it.text(if (check.text("kind") in AFTER_THE_OTHER) "end" else "start")) }
    val values = arrayOf<Pair<String, Any?>>(
        "name" to planName(people.firstOrNull { it.text("userId") == check.text("userId") }),
        "other" to if (other == null || at == null) plan("check.somethingElse")
            else plan("check.other", "title" to other.text("title"), "time" to clock.time(at)),
        "thing" to (bookables.firstOrNull { it.id == check.text("bookableId") }?.text("name") ?: plan("check.something")),
        "time" to clock.duration(check.optInt("minutes")),
    )
    val key = "check.${check.text("kind")}"
    return if (check.text("kind") in setOf("short", "seats")) planCount(key, check.optInt("count"), *values)
        else plan(key, *values)
}

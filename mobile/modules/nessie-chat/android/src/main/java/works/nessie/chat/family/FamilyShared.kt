package works.nessie.chat

import android.icu.text.ListFormatter
import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import works.nessie.family.ui.FamNotice
import works.nessie.family.ui.FamNoticeTone
import works.nessie.family.ui.FamPerson
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.famHasLongTimes
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieSpace

/**
 * Text from `Family.xcstrings`, the catalogue built from the family web section's own wording
 * (`node interface/family-strings.mjs`).
 */
internal fun PageSession.fam(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("Family", key, *values)

internal fun PageSession.famCount(key: String, count: Int, vararg values: Pair<String, Any?>): String =
    copy.familyCount(key, count, *values)

/** A counted line (`key_one`, `key_few`, `key_other`), in the reader's language. */
internal fun PageCopy.familyCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val form = when {
        count == 1 -> "one"
        locale.language == "cs" && count in 2..4 -> "few"
        else -> "other"
    }
    val specific = text("Family", "${key}_$form", "count" to count, *values)
    return if (specific != "${key}_$form") specific else text("Family", "${key}_other", "count" to count, *values)
}

/** Names as a sentence says them: "Sarah, Tom and Jo". */
internal fun PageSession.famList(names: List<String>): String =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListFormatter.getInstance(copy.locale).format(names)
    else names.joinToString(fam("chat.listSeparator"))

internal fun familyDetails(vararg parts: String?): String? =
    parts.filterNotNull().filter(String::isNotEmpty).joinToString(" · ").ifEmpty { null }

internal fun JSONObject.strings(name: String): List<String> {
    val list = optJSONArray(name) ?: return emptyList()
    return (0 until list.length()).mapNotNull { list.opt(it) as? String }
}

/** A read the screen can do without: null when it was refused. */
internal suspend fun <T> familyOptional(read: suspend () -> T): T? =
    try { read() } catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { null }

/** One write; false when the server refused it. */
internal suspend fun familyTry(write: suspend () -> Unit): Boolean = familyOptional { write() } != null

/**
 * Words, a field or buttons standing in a section card where a row would: set in from the card's
 * edges as a row is, a step apart. A section sets its children flush, as rows want.
 */
@Composable
internal fun FamilyCardBlock(content: @Composable ColumnScope.() -> Unit) = NessiePageMargin {
    Column(
        Modifier.fillMaxWidth().padding(vertical = NessieSpace.s12),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s12), content = content,
    )
}

/** What was refused, in the family's words. */
@Composable
internal fun FamilyRefusal(text: String, modifier: Modifier = Modifier) =
    FamNotice(text, modifier, icon = NessieIconName.Warning, tone = FamNoticeTone.Danger)

/** The same under a control of a shared form. `inCard` inside a section. */
@Composable
internal fun FamilyRefusalLine(text: String, inCard: Boolean = false) {
    if (inCard) FamilyCardBlock { FamilyRefusal(text) } else NessiePageMargin { FamilyRefusal(text) }
}

/**
 * Local days and instants as the family screens read and write them. A day's item with no time is
 * local midnight, the rule the web Lists and Calendar share.
 */
internal object FamilyDay {
    const val HOUR_MS = 60L * 60 * 1000
    const val DAY_MS = 24 * HOUR_MS

    fun calendar(at: Date = Date()): Calendar = Calendar.getInstance().apply { time = at }

    /** An instant the server sent (`2026-12-24T09:30:00.000Z`). */
    fun instant(text: String): Date? = if (text.isEmpty()) null else parseTime(text)

    fun iso(date: Date): String = wireTime(date)

    fun startOfDay(date: Date): Date = calendar(date).apply {
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.time

    fun adding(days: Int, to: Date): Date = calendar(to).apply { add(Calendar.DAY_OF_YEAR, days) }.time

    /** Whole local days from one day to another. */
    fun daysBetween(from: Date, to: Date): Int =
        Math.round((startOfDay(to).time - startOfDay(from).time) / DAY_MS.toDouble()).toInt()

    /** `YYYY-MM-DD` of a local day. */
    fun key(date: Date): String {
        val day = calendar(date)
        return String.format(Locale.ROOT, "%04d-%02d-%02d", day.get(Calendar.YEAR),
            day.get(Calendar.MONTH) + 1, day.get(Calendar.DAY_OF_MONTH))
    }

    private val dayKey = Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2}""")

    /** Local midnight of a `YYYY-MM-DD` day; null for anything else. */
    fun dateOf(key: String): Date? {
        if (!dayKey.matches(key)) return null
        val (year, month, day) = key.split("-").map(String::toInt)
        val date = Calendar.getInstance().apply {
            clear()
            set(year, month - 1, day)
        }.time
        return date.takeIf { key(it) == key }
    }

    fun isMidnight(date: Date): Boolean {
        val clock = calendar(date)
        return clock.get(Calendar.HOUR_OF_DAY) == 0 && clock.get(Calendar.MINUTE) == 0
    }

    /** A local day with the hours and minutes of another instant. */
    fun joining(day: Date, time: Date): Date {
        val clock = calendar(time)
        return calendar(startOfDay(day)).apply {
            set(Calendar.HOUR_OF_DAY, clock.get(Calendar.HOUR_OF_DAY))
            set(Calendar.MINUTE, clock.get(Calendar.MINUTE))
        }.time
    }

    fun time(date: Date, locale: Locale): String = DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(date)

    /** A whole hour beside the day's grid: "17:00", or "5 PM" where a clock has twelve hours. */
    fun hour(date: Date, locale: Locale): String =
        if (famHasLongTimes(locale)) shaped("j", date, locale) else time(date, locale)

    private fun shaped(skeleton: String, date: Date, locale: Locale): String =
        SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(date)

    /** "Thu 24 Dec". */
    fun shortDay(date: Date, locale: Locale) = shaped("EEEdMMM", date, locale)

    /** "Thursday 24 December". */
    fun longDay(date: Date, locale: Locale) = shaped("EEEEdMMMM", date, locale)

    /** "Thu", a day of the week strip. */
    fun weekday(date: Date, locale: Locale): String = SimpleDateFormat("EEE", locale).format(date)

    /** "24", under it. */
    fun dayNumber(date: Date, locale: Locale): String = SimpleDateFormat("d", locale).format(date)

    /** "24 Dec". */
    fun dayAndMonth(date: Date, locale: Locale) = shaped("dMMM", date, locale)
}

/** The signed-in person as the family screens need them (`GET /api/auth/me`). */
internal data class FamilyViewer(
    val userId: String,
    /** An owner or admin of the family: a parent. */
    val parent: Boolean,
    /** The person who made the family: its owner. Everybody else joined by invitation. */
    val madeTheFamily: Boolean,
    val supervised: Boolean,
    /** The age band a parent recorded for a child (`under-6` … `16-17`); empty when none. */
    val ageBand: String,
    val teamName: String,
) {
    /**
     * How the family is drawn for this person (`familyPresentation` in
     * `admin/src/navigation/family-sections.ts`): the grown-ups' layout, a child's (8 to 12, or no
     * age recorded) and a young child's (under 8). It never decides what the person may do.
     */
    val presentation: FamilyPresentation
        get() = when {
            !supervised || ageBand == "13-15" || ageBand == "16-17" -> FamilyPresentation.GrownUp
            ageBand == "under-6" || ageBand == "6-7" -> FamilyPresentation.Young
            else -> FamilyPresentation.Child
        }
}

internal enum class FamilyPresentation { GrownUp, Child, Young }

internal suspend fun PageSession.familyViewer(): FamilyViewer = familyViewer(projObj("/api/auth/me"))

/** The same, from an account already read. */
internal fun PageSession.familyViewer(me: JSONObject): FamilyViewer {
    val team = route.teams.firstOrNull { it.id == route.team }?.directoryName.orEmpty()
    val roles = me.obj("user").strings("roleIds")
    val supervised = me.obj("context").optBoolean("supervised")
    return FamilyViewer(
        userId = me.obj("user").id,
        parent = roles.any { it == "owner" || it == "admin" },
        madeTheFamily = !supervised && "owner" in roles,
        supervised = supervised,
        ageBand = me.obj("context").text("ageBand"),
        teamName = team,
    )
}

private val oldestFirst = compareBy<JSONObject>({ it.text("createdAt") }, { it.id })

/**
 * The family chat is the team's oldest live public room (`findTeamMainChat` on the web), and it
 * names the family's own project.
 */
internal fun familyMainChat(channels: List<JSONObject>): JSONObject? = channels.filter {
    it.text("archivedAt").isEmpty() && it.text("deletedAt").isEmpty() && it.text("type") == "standard" &&
        it.text("visibility") == "public" && it.text("systemChannelType").isEmpty() &&
        it.text("dashboardId").isEmpty()
}.minWithOrNull(oldestFirst)

/** Null when the family has no chat yet, which is an answer and not a failure. */
internal suspend fun PageSession.familyProjectId(): String? =
    familyMainChat(projRows("/api/v1/messaging/channels"))?.text("projectId")?.ifEmpty { null }

internal enum class FamilyListKind { Shopping, ToDo, Other }

/**
 * A family list is a board of the family's project; an item is a ticket on it, and ticking an item
 * moves it to the board's done column (`admin/src/family/lists/list-model.ts`).
 */
internal data class FamilyList(val board: JSONObject, val kind: FamilyListKind) {
    val id: String get() = board.id
    val name: String get() = board.text("name")
}

internal data class FamilyListItem(val task: JSONObject, val ticked: Boolean) {
    val id: String get() = task.id
    val title: String get() = task.text("title")
}

internal object FamilyLists {
    private fun JSONObject.position(missing: Double = 0.0): Double =
        (opt("position") as? Number)?.toDouble() ?: missing

    /**
     * Shopping and To do first, found by the starting set's own rules and never by name (the
     * family renames them): To do is the project's default board, Shopping its oldest other one.
     */
    fun ordered(boards: List<JSONObject>): List<FamilyList> {
        val live = boards.filter { it.text("archivedAt").isEmpty() }
        val dated = live.filter { it.text("createdAt").isNotEmpty() }
        val toDo = dated.firstOrNull { it.optBoolean("isDefault") }
        val shopping = dated.filter { !it.optBoolean("isDefault") }.minWithOrNull(oldestFirst)
        val rest = live.filter { it.id != toDo?.id && it.id != shopping?.id }.sortedBy { it.position() }
        return listOfNotNull(
            shopping?.let { FamilyList(it, FamilyListKind.Shopping) },
            toDo?.let { FamilyList(it, FamilyListKind.ToDo) },
        ) + rest.map { FamilyList(it, FamilyListKind.Other) }
    }

    /** The board's first open column and its first done column; null when it has no done column. */
    fun columns(board: JSONObject): Pair<String, String>? {
        val columns = board.rows("columns").sortedBy { it.position() }
        val ticked = columns.firstOrNull { it.text("category") == "done" } ?: return null
        val open = columns.firstOrNull { it.text("category") != "done" } ?: return null
        return open.id to ticked.id
    }

    fun isTicked(task: JSONObject, board: JSONObject): Boolean {
        val column = board.rows("columns").firstOrNull { it.id == task.text("columnId") }
        return if (column != null) column.text("category") == "done" else task.text("status") == "done"
    }

    /** The board's live items; archived and cancelled ones are not on the list. */
    fun items(tasks: List<JSONObject>, board: JSONObject): List<FamilyListItem> =
        tasks.filter { it.text("archivedAt").isEmpty() && it.text("status") != "cancelled" }
            .map { FamilyListItem(it, isTicked(it, board)) }

    /**
     * Open items in the list's own order (oldest first where the board has none), then ticked
     * ones, most recently ticked first, each with any tap the server has not confirmed drawn.
     */
    fun split(items: List<FamilyListItem>, pending: Map<String, Boolean>): Pair<List<FamilyListItem>, List<FamilyListItem>> {
        val drawn = items.map { item ->
            val asked = pending[item.id]
            if (asked == null || asked == item.ticked) item else item.copy(ticked = asked)
        }
        val open = drawn.filter { !it.ticked }.sortedWith(
            compareBy<FamilyListItem>({ it.task.position(Double.MAX_VALUE) }, { it.task.text("createdAt") }))
        val ticked = drawn.filter { it.ticked }.sortedByDescending { it.task.text("updatedAt") }
        return open to ticked
    }

    /** Taps the server now agrees with, or whose item is gone, are settled. */
    fun settled(pending: Map<String, Boolean>, items: List<FamilyListItem>): Map<String, Boolean> {
        val server = items.associate { it.id to it.ticked }
        return pending.filter { (id, asked) -> server[id] != null && server[id] != asked }
    }
}

/** An item's day as a person reads it ("Today", "Tomorrow, 16:00", "Thu 24 Dec"), and whether it is late. */
internal fun PageSession.familyDayLine(task: JSONObject, now: Date): Pair<String, Boolean>? {
    val due = FamilyDay.instant(task.text("dueDate")) ?: return null
    val days = FamilyDay.daysBetween(now, due)
    val timed = !FamilyDay.isMidnight(due)
    val day = when (days) {
        0 -> fam("lists.day.today")
        1 -> fam("lists.day.tomorrow")
        -1 -> fam("lists.day.yesterday")
        else -> FamilyDay.shortDay(due, copy.locale)
    }
    val text = if (timed) fam("lists.day.at", "date" to day, "time" to FamilyDay.time(due, copy.locale)) else day
    return text to (if (timed) due.before(now) else days < 0)
}

/** Whom an item can be for (`GET /api/v1/tasks/assignees`), the reader first. */
internal data class FamilyPerson(val id: String, val name: String, val isSelf: Boolean, val colour: FamPersonColour) {
    val disc: FamPerson get() = FamPerson(id, name, colour)
}

internal fun familyRoster(users: List<JSONObject>, me: String): List<FamilyPerson> {
    val colours = FamilyColours.of(users)
    val people = users.map {
        FamilyPerson(it.id, it.text("displayName"), it.id == me, colours[it.id] ?: FamPersonColour.Family)
    }
    return people.filter { it.isSelf } + people.filter { !it.isSelf }
}

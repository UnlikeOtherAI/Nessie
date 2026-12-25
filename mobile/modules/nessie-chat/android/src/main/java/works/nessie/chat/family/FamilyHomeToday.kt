package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import java.util.Calendar
import java.util.Date
import works.nessie.ui.*

private const val TOMORROW_ROWS = 3

private class FamilyHomeWeek(
    val days: List<FamilyWeekDay>, val faces: Map<String, FamilyFace>, val unconnected: Boolean,
)

private fun monday(date: Date): Date {
    val day = FamilyDay.startOfDay(date)
    val weekday = FamilyDay.calendar(day).get(Calendar.DAY_OF_WEEK)
    return FamilyDay.adding(-((weekday + 5) % 7), day)
}

private suspend fun PageSession.familyHomeWeek(today: Date): FamilyHomeWeek {
    // Sunday's tomorrow is next week's Monday: read through it.
    val from = monday(today)
    val to = FamilyDay.adding(7, monday(FamilyDay.adding(1, today)))
    val week = projObj(
        "/api/v1/comms/calendar/team-week?from=" + Uri.encode(FamilyDay.iso(from)) +
            "&to=" + Uri.encode(FamilyDay.iso(to)))
    val own = week.rows("people").firstOrNull { it.optBoolean("self") }
    return FamilyHomeWeek(
        FamilyWeek.layout(week, today, count = 2), familyFaces(week).associateBy { it.id },
        unconnected = own?.text("calendar") == "not_connected")
}

/**
 * Today: the day's entries from the week the family shares, earliest first, through the Calendar's
 * own read and row. A grown-up sees the whole family's day and the start of tomorrow; a child sees
 * what is theirs and what is everyone's. [limit] is the most rows of today; null for all of them.
 */
@Composable
internal fun FamilyHomeToday(session: PageSession, viewer: FamilyViewer, now: Date, limit: Int?, version: Int) {
    val actions = rememberActions()
    val today = FamilyDay.startOfDay(now)
    val read = readPage("${session.route.owner}:today:${FamilyDay.key(today)}", version + actions.version) {
        session.familyHomeWeek(today)
    }
    val week = read.value
    if (week == null) {
        FamilyHomeWaiting(session, session.famHome("home.today.title"), read.failed, actions::refresh)
        return
    }
    val own = viewer.presentation != FamilyPresentation.GrownUp
    val young = viewer.presentation == FamilyPresentation.Young
    val all = week.days.firstOrNull()?.entries.orEmpty().filter { !own || it.isFor(viewer.userId) }
    val todays = if (limit == null) all else all.take(limit)
    val next = if (own) emptyList() else week.days.getOrNull(1)?.entries.orEmpty().take(TOMORROW_ROWS)

    FamilyHomeCard(
        session.famHome("home.today.title"),
        trailing = {
            NessieLink(
                session.famHome(if (young) "home.today.day" else "home.today.week"),
                { session.open(FamilyPaths.CALENDAR) })
        },
    ) {
        if (todays.isEmpty()) NessieListRow(session.famHome("home.today.empty"), titleLines = 3)
        todays.forEach { entry ->
            key(entry.id) { FamilyCalendarEntryRow(session, entry, week.faces, false, null) }
        }
        if (next.isNotEmpty()) {
            NessiePageMargin {
                NessieText(
                    session.famHome("home.today.tomorrow"), role = NessieTextRole.LabelStrong,
                    color = NessieColorRole.InkMuted)
            }
            next.forEach { entry ->
                key("tomorrow:${entry.id}") { FamilyCalendarEntryRow(session, entry, week.faces, false, null) }
            }
        }
        if (!own) {
            NessiePageMargin {
                NessieLink(
                    session.famHome("home.today.add"),
                    { session.open("${FamilyPaths.CALENDAR}?new=${FamilyDay.key(now)}") })
            }
        }
        if (viewer.presentation == FamilyPresentation.GrownUp && !viewer.supervised && week.unconnected) {
            NessiePageMargin {
                NessieLink(session.famHome("home.today.connect"), { session.open(FamilyPaths.ME) })
            }
        }
    }
}

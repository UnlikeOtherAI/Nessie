package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Date
import works.nessie.family.ui.FamSpace
import works.nessie.ui.NessieToast

private const val KEEP_FRESH_MS = 5 * 60_000L
private const val UNDO_SECONDS = 20

/** From here seven days fit beside each other. */
private val WEEK_FROM = 600.dp

private class FamilyWeekData(
    val week: JSONObject,
    val days: List<FamilyWeekDay>,
    /** Everybody in the family, in the roster's order, and by id. */
    val people: List<FamilyFace>,
    val faces: Map<String, FamilyFace>,
    /** This installation offers a calendar to connect. */
    val canConnect: Boolean,
    val checkedAt: Date,
) {
    fun holds(event: JSONObject): Boolean = days.any { day -> day.entries.any { it.id == "entry:" + event.id } }
}

private suspend fun PageSession.familyCanConnect(): Boolean =
    familyOptional { projObj("/api/v1/comms/providers").rows("providers") }.orEmpty()
        .any { it.optBoolean("available") }

/**
 * The family's next seven days on one screen (docs/plans/2026-12-22-family-redesign/calendar.md):
 * the family's own calendar, each person's connected calendar as far as they show the family, and
 * the family's dated to-dos, from today (`GET /api/v1/comms/calendar/team-week`). Names to choose
 * whose week, a strip of the days, the day against the clock (a tablet's whole week), and a line
 * that says when it was last checked and what it covers. A child's screen is "My week": what is
 * theirs and the whole family's, with nobody else to choose. An entry opens; the family's own can
 * be changed and removed.
 */
@Composable
internal fun FamilyWeekPage(session: PageSession, viewer: FamilyViewer) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val locale = session.copy.locale
    val child = viewer.presentation == FamilyPresentation.Child
    // `?new=YYYY-MM-DD`: Home's "Add" on Today, a link, a page tool.
    val askedDay = session.uri.getQueryParameter("new")
    val asked = askedDay?.let(FamilyDay::dateOf)
    var today by remember { mutableStateOf(FamilyDay.startOfDay(Date())) }
    // How far the seven days on screen start from today; 0 is "from today".
    var offset by remember {
        mutableIntStateOf(FamilyDay.daysBetween(today, FamilyWeek.rangeStart(today, asked ?: today)))
    }
    // Whose week: never remembered, so the screen always opens on everyone.
    var chosen by remember { mutableStateOf<String?>(null) }
    // The day in hand: a phone shows it alone, a week draws it wider.
    var selected by remember { mutableStateOf(FamilyDay.key(asked ?: today)) }
    var target by remember { mutableStateOf<FamilyEntryTarget?>(null) }
    var facts by remember { mutableStateOf<FamilyWeekEntry?>(null) }
    var askedOpen by remember { mutableStateOf(false) }
    // The entry just added, marked until the next press, and the one the screen has gone to.
    var added by remember { mutableStateOf<JSONObject?>(null) }
    var shownAdded by remember { mutableStateOf<String?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    // Whether this installation offers a calendar to connect; read once.
    var canConnect by remember { mutableStateOf<Boolean?>(null) }
    val start = FamilyDay.adding(offset, today)

    // Other days' entries are never drawn under these dates: the read is keyed by its first day.
    val read = readPage(session.route.owner to FamilyDay.key(start), actions.version) {
        coroutineScope {
            val connect = async { canConnect ?: (!viewer.supervised && session.familyCanConnect()) }
            val week = session.projObj(
                "/api/v1/comms/calendar/team-week?from=" + Uri.encode(FamilyDay.iso(start)) +
                    "&to=" + Uri.encode(FamilyDay.iso(FamilyDay.adding(7, start))))
            val people = session.familyFaces(week)
            val offers = connect.await().also { canConnect = it }
            FamilyWeekData(
                week, FamilyWeek.layout(week, start), people, people.associateBy { it.id }, offers, Date())
        }
    }
    val data = read.value
    // The one person whose week is drawn: a child's own, or the one chosen. Null is everyone's.
    val who = if (child) data?.people?.firstOrNull { it.isSelf }?.id ?: viewer.userId else chosen
    // The seven days as they are known: with nothing on them until they have been read.
    val days = remember(data, who, start) {
        data?.days?.map { it.shownFor(who) } ?: List(7) { FamilyWeekDay(FamilyDay.adding(it, start), emptyList()) }
    }

    /** "Added" and its mark stay until the next press anywhere else. */
    fun settle() {
        added = null
        toast = null
    }
    fun move(next: Int) {
        settle()
        offset = next
        selected = FamilyDay.key(FamilyDay.adding(next, today))
    }
    fun add(day: Date) {
        settle()
        target = FamilyEntryTarget.New(day, who)
    }
    fun open(entry: FamilyWeekEntry) {
        settle()
        val calendar = entry.calendar
        val event = entry.event
        if (entry.kind == FamilyEntryKind.Entry && calendar != null && event != null) {
            target = FamilyEntryTarget.Existing(calendar, event)
        } else {
            facts = entry
        }
    }
    fun undo(event: JSONObject) {
        scope.launch {
            val removed = familyTry {
                session.exchange("$FAMILY_CALENDARS/events/${segment(event.id)}", "DELETE")
            }
            if (!removed) {
                toast = NessieToast(session.fam("calendar.entry.failed"))
                return@launch
            }
            if (added?.id == event.id) added = null
            actions.refresh()
        }
    }
    fun closeEntry(outcome: FamilyEntryOutcome) {
        target = null
        // The address stops asking for a new entry, so coming back does not open it again.
        if (askedOpen) {
            askedOpen = false
            session.open(FamilyPaths.CALENDAR)
        }
        when (outcome) {
            FamilyEntryOutcome.Cancelled -> return
            FamilyEntryOutcome.Changed -> settle()
            is FamilyEntryOutcome.Added -> {
                val event = outcome.event
                val day = FamilyDay.startOfDay(FamilyDay.instant(event.text("start")) ?: start)
                // The seven days move only when the new entry is outside them.
                offset = FamilyDay.daysBetween(today, FamilyWeek.rangeStart(start, day))
                // The chosen person stays unless that would hide what was just added.
                val person = chosen
                if (person != null && !event.optBoolean("everyone") && person !in event.strings("attendees")) {
                    chosen = null
                }
                added = event
                toast = NessieToast(
                    session.fam("calendar.added", "day" to FamilyDay.longDay(day, locale)),
                    actionTitle = session.fam("calendar.undo"), onAction = { undo(event) },
                    seconds = UNDO_SECONDS, id = event.id,
                )
            }
        }
        actions.refresh()
    }

    // A day asked for opens its form, also when the screen is already up.
    LaunchedEffect(askedDay) {
        val day = asked ?: return@LaunchedEffect
        move(FamilyDay.daysBetween(today, FamilyWeek.rangeStart(start, day)))
        selected = FamilyDay.key(day)
        target = FamilyEntryTarget.New(day, who)
        askedOpen = true
    }
    // A new entry: the screen goes to its day once the days that hold it have been read.
    LaunchedEffect(data, added) {
        val event = added ?: return@LaunchedEffect
        if (shownAdded == event.id || data?.holds(event) != true) return@LaunchedEffect
        val day = FamilyDay.instant(event.text("start"))?.let(FamilyDay::key) ?: return@LaunchedEffect
        shownAdded = event.id
        selected = day
    }
    // The days are read again when the person comes back to them and every five minutes while
    // they can be seen, so a screen left open overnight moves on to the new day.
    RefreshVisiblePage(session, read.loading, KEEP_FRESH_MS) {
        val now = FamilyDay.startOfDay(Date())
        if (now != today) {
            today = now
            selected = FamilyDay.key(FamilyDay.adding(offset, now))
        }
        actions.refresh()
    }

    val person = chosen?.let { data?.faces?.get(it) }
    val title = when {
        child -> session.fam("calendar.myWeek")
        person == null -> session.fam("calendar.title")
        person.isSelf -> session.fam("calendar.whose.headingYou")
        else -> session.fam("calendar.whose.heading", "name" to person.said)
    }
    val isHome = offset == 0 && selected == FamilyDay.key(today)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= WEEK_FROM
        FamilyScreen(
            session, title, isWide = true, spacing = FamSpace.pad, onRefresh = { actions.refresh() },
            action = FamilyHeaderAction(session.fam("calendar.entry.open"), tag = "family.calendar.add") {
                add(FamilyDay.dateOf(selected) ?: start)
            },
            toast = toast, onDismissToast = { toast = null },
        ) {
            if (!child && data != null && data.people.size > 1) {
                FamilyWhoseWeek(session, data.people, chosen) {
                    settle()
                    chosen = it
                }
            }
            FamilyStack {
                FamilyWeekStrip(
                    session, days, data?.faces.orEmpty(), today, chosen = if (wide) null else selected,
                    choose = {
                        settle()
                        selected = it
                    },
                    moveBy = { move(offset + it) }, jump = { move(FamilyDay.daysBetween(today, it)) },
                    backToToday = if (isHome) null else ({ move(0) }),
                )
            }
            FamilyStack(spacing = FamSpace.section) {
                FamilyLoad(
                    session, read, session.fam("calendar.weekError"), rows = 6, retry = actions::refresh,
                ) { loaded ->
                    FamilyWeekHours(
                        session, if (wide) days else days.filter { it.id == selected }, loaded.faces, who, child, today,
                        marked = added?.let { "entry:" + it.id }, wide = selected, add = ::add, open = ::open,
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(FamSpace.inner)) {
                        // A check that failed leaves the days that are showing, and says so.
                        FamilyWeekFreshness(
                            session, loaded.week, loaded.checkedAt, failed = read.failed, checking = read.loading,
                            retry = actions::refresh,
                        )
                        if (!viewer.supervised) FamilyCalendarSettingsRow(session, loaded.week, loaded.canConnect)
                    }
                }
            }
        }
    }

    target?.let { current ->
        FamilyCalendarEntrySheet(
            session, current, familyCalendar = data?.let { FamilyWeek.familyCalendar(it.week) },
            familyName = viewer.teamName.ifEmpty { session.fam("calendar.title") },
            people = data?.let { FamilyWeek.roster(it.week) }.orEmpty(), child = child, onClose = ::closeEntry,
        )
    }
    facts?.let { entry ->
        FamilyEventFactsSheet(session, entry, entry.userId?.let { data?.faces?.get(it)?.said }) { facts = null }
    }
}

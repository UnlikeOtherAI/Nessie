package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

private const val KEEP_FRESH_MS = 5 * 60_000L
private const val UNDO_SECONDS = 20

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
 * the family's dated to-dos, from today (`GET /api/v1/comms/calendar/team-week`). A strip of the
 * days, names to choose whose week, one list, and a line that says when it was last checked and
 * what it covers. A child's screen is "My week": what is theirs and the whole family's, with
 * nobody else to choose. An entry opens; the family's own can be changed and removed.
 */
@OptIn(ExperimentalFoundationApi::class)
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
    var selected by remember { mutableStateOf(FamilyDay.key(asked ?: today)) }
    var target by remember { mutableStateOf<FamilyEntryTarget?>(null) }
    var facts by remember { mutableStateOf<FamilyWeekEntry?>(null) }
    var askedOpen by remember { mutableStateOf(false) }
    // The entry just added, marked in the list until the next press, and the one the list went to.
    var added by remember { mutableStateOf<JSONObject?>(null) }
    var shownAdded by remember { mutableStateOf<String?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    // Whether this installation offers a calendar to connect; read once.
    var canConnect by remember { mutableStateOf<Boolean?>(null) }
    val anchors = remember { mutableMapOf<String, BringIntoViewRequester>() }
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
    val days = remember(data, who) { data?.days.orEmpty().map { it.shownFor(who) } }
    // Today and tomorrow always have a heading, so an empty one still says so.
    val groups = remember(days, today) {
        FamilyWeek.groups(days, setOf(FamilyDay.key(today), FamilyDay.key(FamilyDay.adding(1, today))))
    }

    /** "Added" and its mark stay until the next press anywhere else. */
    fun settle() {
        added = null
        toast = null
    }
    fun move(next: Int) {
        settle()
        if (next == offset) return
        offset = next
        selected = FamilyDay.key(FamilyDay.adding(next, today))
    }
    /** Where a day is in the list: its section, or its place in a line of empty days. */
    fun anchor(day: String): BringIntoViewRequester? = groups.firstOrNull { it.holds(day) }?.let { anchors[it.id] }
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
    // A new entry: the list goes to its day once the days that hold it have been read.
    LaunchedEffect(data, added) {
        val event = added ?: return@LaunchedEffect
        if (shownAdded == event.id || data?.holds(event) != true) return@LaunchedEffect
        val day = FamilyDay.instant(event.text("start"))?.let(FamilyDay::key) ?: return@LaunchedEffect
        shownAdded = event.id
        selected = day
        anchor(day)?.bringIntoView()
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
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= NessieSize.readableWidth
        // As many columns of days as fit: two on a tablet held upright, three or more turned.
        val columns = if (wide) (maxWidth / (NessieSize.readableWidth / 2)).toInt().coerceIn(2, 7) else 1
        NessieScreen(
            surface = NessieScreenSurface.Grouped,
            width = if (wide) NessieScreenWidth.Full else NessieScreenWidth.Readable,
            onRefresh = { actions.refresh() },
            topBar = {
                NessieTopBar(title, leading = familyLeading(session), actions = listOfNotNull(
                    NessieBarAction(NessieIconName.Calendar, session.fam("calendar.today")) { move(0) }
                        .takeIf { offset != 0 },
                    NessieBarAction(NessieIconName.Plus, session.fam("calendar.entry.open")) { add(start) },
                ))
            },
            toast = toast,
            onDismissToast = { toast = null },
        ) {
            FamilyWeekRange(
                session, start, moveBy = { move(offset + it) },
                jump = { move(FamilyDay.daysBetween(today, it)) },
            )
            when {
                data == null && read.failed ->
                    NessieErrorState(session.fam("calendar.weekError"), onRetry = actions::refresh)
                data == null -> NessieSkeleton()
                else -> {
                    NessieTabStrip(
                        selected,
                        { day ->
                            settle()
                            selected = day
                            scope.launch { anchor(day)?.bringIntoView() }
                        },
                        days.map { NessieTab(it.id, FamilyDay.weekdayAndDay(it.date, locale), it.entries.size) },
                    )
                    if (!child && data.people.size > 1) {
                        FamilyWhoseWeek(session, data.people, chosen) {
                            settle()
                            chosen = it
                        }
                    }
                    // A check that failed leaves the days that are showing, and says so.
                    FamilyWeekFreshness(
                        session, data.week, data.checkedAt, failed = read.failed, checking = read.loading,
                        retry = actions::refresh,
                    )
                    FamilyWeekAgenda(
                        FamilyAgendaScope(
                            session, data.faces, who, child, today, marked = added?.let { "entry:" + it.id },
                            anchors, ::add, ::open,
                        ),
                        groups, columns,
                    )
                    if (!viewer.supervised) FamilyCalendarSettingsRow(session, data.week, data.canConnect)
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

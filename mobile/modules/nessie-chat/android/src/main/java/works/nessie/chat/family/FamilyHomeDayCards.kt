package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import java.util.Date
import works.nessie.family.ui.*
import works.nessie.ui.NessieIconName

/** How much of tomorrow a grown-up's card shows once today is listed. */
private const val TOMORROW_ROWS = 3

/** The next entry says how long until it starts inside this many minutes. */
private const val SOON = 60

/**
 * Today: the day's entries from the week the family shares, earliest first, as rows. A grown-up sees
 * the whole family's day, then the start of tomorrow, and can add an entry; a child sees what is
 * theirs and what is everyone's.
 */
@Composable
internal fun FamilyTodayCard(session: PageSession, state: FamilyHomeState, viewer: FamilyViewer, limit: Int) {
    val scope = rememberCoroutineScope()
    val own = viewer.presentation != FamilyPresentation.GrownUp
    val now by familyClock()
    val week = session.fam(if (viewer.presentation == FamilyPresentation.Young) "home.today.day" else "home.today.week")
    FamSection(
        session.fam("home.today.title"), Modifier.testTag("family.home.today"),
        trailing = { FamLink(week, { session.open(FamilyPaths.CALENDAR) }) },
    ) {
        FamilyLoad(session, state.day, retry = { scope.launch { state.readDay() } }) { day ->
            val days = day.days.map { if (own) it.shownFor(viewer.userId) else it }
            val today = days.firstOrNull()?.entries.orEmpty().take(if (own) limit else Int.MAX_VALUE)
            val tomorrow = if (own) emptyList() else days.getOrNull(1)?.entries.orEmpty().take(TOMORROW_ROWS)
            Column {
                if (today.isEmpty()) FamQuiet(session.fam("home.today.empty"))
                FamilyDayRows(session, today, day.days.firstOrNull()?.entries.orEmpty(), day.faces, now)
                if (tomorrow.isNotEmpty()) {
                    FamText(
                        session.fam("home.today.tomorrow"), FamType.Strong,
                        Modifier.padding(top = 14.dp, bottom = FamSpace.hair),
                        colour = LocalFamPalette.current.inkMuted, isHeading = true)
                    FamilyDayRows(session, tomorrow, day.days.getOrNull(1)?.entries.orEmpty(), day.faces, now)
                }
                if (!own) FamilyTodayLinks(session, viewer, day, now)
            }
        }
    }
}

@Composable
private fun FamilyTodayLinks(session: PageSession, viewer: FamilyViewer, day: FamilyHomeState.Day, now: Date) {
    val apart = Modifier.padding(top = FamSpace.inner)
    FamLink(
        session.fam("home.today.add"), { session.open(FamilyPaths.CALENDAR + "?new=" + FamilyDay.key(now)) }, apart)
    val mine = day.week.rows("people").firstOrNull { it.optBoolean("self") }
    if (!viewer.supervised && mine?.text("calendar") == "not_connected") {
        FamLink(session.fam("home.today.connect"), { session.open(FamilyPaths.MYSELF) }, apart)
    }
}

/** `whole` is the day they belong to, for what an entry stands against. */
@Composable
private fun FamilyDayRows(
    session: PageSession, entries: List<FamilyWeekEntry>, whole: List<FamilyWeekEntry>,
    faces: Map<String, FamilyFace>, now: Date,
) {
    val next = entries.firstOrNull { !it.allDay && it.kind != FamilyEntryKind.Item && it.start.after(now) }
    entries.forEach { entry ->
        key(entry.id) {
            val minutes = ((entry.start.time - now.time + 59_999) / 60_000).toInt()
            FamilyCalendarEntryRow(
                session, entry, faces, now,
                soon = if (entry === next && minutes <= SOON) session.famCount("home.today.soon", minutes) else null,
                clash = FamilyClashWords.against(session, entry, whole),
            ) { session.open(FamilyPaths.CALENDAR) }
        }
    }
}

/**
 * Overdue first, then today's, then the rest; inside each, the list's own order (`urgency` in
 * `admin/src/family/home/home-model.ts`).
 */
internal object FamilyHomeItems {
    const val PREVIEW_LIMIT = 5

    fun urgency(item: FamilyListItem, now: Date): Int {
        val due = FamilyDay.instant(item.task.text("dueDate")) ?: return 2
        val day = FamilyDay.startOfDay(due)
        val today = FamilyDay.startOfDay(now)
        return when {
            day.before(today) -> 0
            day == today -> if (!FamilyDay.isMidnight(due) && due.before(now)) 0 else 1
            else -> 2
        }
    }

    /**
     * A card's rows: the open items, and the ones ticked here since Home opened, each kept where
     * it stood so a tick does not make the list jump.
     */
    fun inPlace(open: List<FamilyListItem>, ticked: List<FamilyListItem>, tickedHere: Set<String>): List<FamilyListItem> =
        (open + ticked.filter { it.id in tickedHere }).sortedWith(
            compareBy<FamilyListItem>(
                { (it.task.opt("position") as? Number)?.toDouble() ?: Double.MAX_VALUE }, { it.task.text("createdAt") }))

    fun urgentFirst(items: List<FamilyListItem>, limit: Int, now: Date): List<FamilyListItem> =
        items.withIndex().sortedWith(compareBy({ urgency(it.value, now) }, { it.index })).take(limit).map { it.value }

    /**
     * A person's jobs for today, done of all: what is given to them and still open, and what of
     * theirs was ticked today.
     */
    fun jobs(open: List<FamilyListItem>, ticked: List<FamilyListItem>, person: String, now: Date): Pair<Int, Int> {
        val today = FamilyDay.startOfDay(now)
        fun mine(item: FamilyListItem) = item.task.text("assigneeUserId") == person
        val done = ticked.count {
            mine(it) && FamilyDay.instant(it.task.text("updatedAt"))?.before(today) == false
        }
        return done to done + open.count(::mine)
    }
}

/** Ticks made on a Home card since it opened, so a ticked row stays where it stood. */
private class FamilyTicks(private val list: FamilyListState) {
    var here by mutableStateOf(emptySet<String>())
        private set

    fun toggle(item: FamilyListItem) {
        here = if (item.ticked) here - item.id else here + item.id
        list.toggle(item)
    }
}

/**
 * Your jobs: what on To do is given to this person, with how many of today's are done. A young
 * child's are cards with one large tick each.
 */
@Composable
internal fun FamilyJobsCard(session: PageSession, list: FamilyListState, viewer: FamilyViewer, limit: Int) {
    val scope = rememberCoroutineScope()
    val ticks = remember(list) { FamilyTicks(list) }
    val young = viewer.presentation == FamilyPresentation.Young
    val now = Date()
    val (done, total) = FamilyHomeItems.jobs(list.open, list.ticked, viewer.userId, now)
    val words = session.fam("home.jobs.progress", "done" to done, "total" to total)
    val rows = FamilyHomeItems.urgentFirst(
        FamilyHomeItems.inPlace(list.open, list.ticked, ticks.here)
            .filter { it.task.text("assigneeUserId") == viewer.userId }, limit, now)
    FamSection(
        session.fam("home.jobs.title"), Modifier.testTag("family.home.jobs"),
        trailing = {
            if (total > 0) FamText(words, FamType.Note, colour = LocalFamPalette.current.inkMuted, isNumbers = true)
        },
    ) {
        FamilyLoad(session, list.phase, retry = { scope.launch { list.load() } }) {
            if (total == 0) FamQuiet(session.fam("home.jobs.empty"))
            if (total > 0 && !young) FamProgress(done.toFloat() / total, words, Modifier.padding(bottom = 6.dp))
            if (total > 0 && done == total) {
                FamNotice(session.fam("home.jobs.allDone"), icon = NessieIconName.Check, tone = FamNoticeTone.Good)
            }
            if (young) {
                Column(verticalArrangement = Arrangement.spacedBy(FamSpace.inner)) {
                    rows.forEach { item ->
                        val title = item.title.ifEmpty { session.fam("lists.untitled") }
                        val tick = if (item.ticked) "lists.item.untick" else "lists.item.tick"
                        key(item.id) {
                            FamJobCard(title, session.fam(tick, "title" to title), item.ticked, { ticks.toggle(item) })
                        }
                    }
                }
            } else {
                FamRows(rows) { item ->
                    FamilyListItemRow(
                        session, item, null, onToggle = { ticks.toggle(item) },
                        onOpen = { session.open(FamilyPaths.list(list.boardId)) })
                }
            }
        }
        list.refusal?.let { FamilyRefusal(it) }
    }
}

/**
 * Shopping or To do on Home: its first open items with one-tap ticks and the way to the whole list.
 * Shopping has a field to add; To do shows what is this person's or nobody's, urgent first.
 */
@Composable
internal fun FamilyHomeListCard(
    session: PageSession, state: FamilyListState, kind: FamilyListKind, viewer: FamilyViewer,
) {
    val scope = rememberCoroutineScope()
    val ticks = remember(state) { FamilyTicks(state) }
    var draft by remember { mutableStateOf("") }
    val shopping = kind == FamilyListKind.Shopping
    val path = FamilyPaths.list(state.boardId)

    fun add() {
        val item = draft.trim()
        if (item.isEmpty()) return
        draft = ""
        state.add(item)
    }

    FamSection(
        session.fam(if (shopping) "home.lists.shopping" else "home.lists.toDo"),
        Modifier.testTag(if (shopping) "family.home.shopping" else "family.home.toDo"),
        trailing = {
            FamLink(
                session.fam(if (shopping) "home.lists.open" else "home.lists.all"),
                { session.open(if (shopping) path else FamilyPaths.LISTS) })
        },
    ) {
        FamilyLoad(session, state.phase, retry = { scope.launch { state.load() } }) { loaded ->
            val placed = FamilyHomeItems.inPlace(state.open, state.ticked, ticks.here)
            val rows = if (shopping) placed.take(FamilyHomeItems.PREVIEW_LIMIT) else FamilyHomeItems.urgentFirst(
                placed.filter { item -> item.task.text("assigneeUserId").let { it.isEmpty() || it == viewer.userId } },
                FamilyHomeItems.PREVIEW_LIMIT, Date())
            if (rows.isEmpty()) {
                FamQuiet(session.fam(if (shopping) "home.lists.shoppingEmpty" else "home.lists.toDoEmpty"))
            }
            FamRows(rows) { item ->
                FamilyListItemRow(
                    session, item, loaded.people.firstOrNull { it.id == item.task.text("assigneeUserId") },
                    onToggle = { ticks.toggle(item) }, onOpen = { session.open(path) })
            }
            if (shopping) {
                FamilyAddItemField(
                    session, draft, { draft = it }, session.fam("home.lists.add"), state.adding, ::add,
                    Modifier.padding(top = 6.dp))
            }
        }
        state.refusal?.let { FamilyRefusal(it) }
    }
}

/** A child's one field to put something on the shopping list, and that it is on it. */
@Composable
internal fun FamilyAddShoppingCard(session: PageSession, state: FamilyListState) {
    var draft by remember { mutableStateOf("") }
    var sent by remember { mutableStateOf<String?>(null) }
    var added by remember { mutableStateOf<String?>(null) }

    fun add() {
        val item = draft.trim()
        if (item.isEmpty() || state.adding) return
        draft = ""
        added = null
        sent = item
        state.add(item)
    }

    // The list says when the add has landed, and whether it was refused.
    LaunchedEffect(state.adding) {
        if (!state.adding && sent != null) {
            added = sent.takeIf { state.refusal == null }
            sent = null
        }
    }

    FamSection(
        session.fam("home.lists.shopping"), Modifier.testTag("family.home.addShopping"),
        trailing = {
            FamLink(session.fam("home.lists.open"), { session.open(FamilyPaths.list(state.boardId)) })
        },
    ) {
        FamilyAddItemField(session, draft, { draft = it }, session.fam("home.lists.addChild"), state.adding, ::add)
        val refusal = state.refusal
        val title = added
        if (refusal != null) {
            FamilyRefusal(refusal)
        } else if (title != null) {
            FamText(
                session.fam("home.lists.added", "title" to title), FamType.Note,
                colour = LocalFamPalette.current.inkMuted)
        }
    }
}

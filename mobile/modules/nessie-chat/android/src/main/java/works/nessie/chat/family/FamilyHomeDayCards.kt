package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.launch
import java.util.Date
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLink
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessieLoadState
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieProgressBar
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionHeader
import works.nessie.ui.NessieSkeletonVariant
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTone

/** How much of tomorrow a grown-up's card shows once today is listed. */
private const val TOMORROW_ROWS = 3

/** A card's one quiet line: nothing on today, nothing left to do. */
@Composable
private fun FamilyQuietLine(text: String, role: NessieTextRole = NessieTextRole.Body) {
    NessiePageMargin { NessieText(text, role = role, color = NessieColorRole.InkMuted) }
}

/**
 * Today: the day's entries from the week the family shares, earliest first, with the Calendar's
 * own row. A grown-up sees the whole family's day, the start of tomorrow, and can add an entry; a
 * child sees what is theirs and what is everyone's.
 */
@Composable
internal fun FamilyTodayCard(session: PageSession, state: FamilyHomeState, viewer: FamilyViewer, limit: Int) {
    val own = viewer.presentation != FamilyPresentation.GrownUp
    NessieSectionHeader(session.fam("home.today.title"), trailing = {
        NessieLink(
            session.fam(if (viewer.presentation == FamilyPresentation.Young) "home.today.day" else "home.today.week"),
            onClick = { session.open(FamilyPaths.CALENDAR) },
        )
    })
    NessieSection(Modifier.testTag("family.home.today")) {
        NessieLoadState(state.day, skeleton = NessieSkeletonVariant.List) { day ->
            val days = day.days.map { if (own) it.shownFor(viewer.userId) else it }
            val today = days.firstOrNull()?.entries.orEmpty().take(if (own) limit else Int.MAX_VALUE)
            val tomorrow = if (own) emptyList() else days.getOrNull(1)?.entries.orEmpty().take(TOMORROW_ROWS)
            if (today.isEmpty()) FamilyQuietLine(session.fam("home.today.empty"))
            today.forEach { entry ->
                key(entry.id) {
                    FamilyCalendarEntryRow(session, entry, day.faces, marked = false) { session.open(FamilyPaths.CALENDAR) }
                }
            }
            if (tomorrow.isNotEmpty()) {
                FamilyQuietLine(session.fam("home.today.tomorrow"), NessieTextRole.LabelStrong)
                tomorrow.forEach { entry ->
                    key(entry.id) {
                        FamilyCalendarEntryRow(session, entry, day.faces, marked = false) {
                            session.open(FamilyPaths.CALENDAR)
                        }
                    }
                }
            }
            if (!own) {
                NessieListRow(
                    session.fam("home.today.add"), leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                    onClick = { session.open(FamilyPaths.CALENDAR + "?new=" + FamilyDay.key(Date())) },
                )
            }
            val mine = day.week.rows("people").firstOrNull { it.optBoolean("self") }
            if (!viewer.supervised && mine?.text("calendar") == "not_connected") {
                NessieListRow(
                    session.fam("home.today.connect"),
                    leading = NessieRowLeading.Icon(NessieIconName.Calendar, NessieTone.Info),
                    accessory = NessieRowAccessory.Chevron, titleLines = 3,
                    onClick = { session.open(FamilyPaths.MYSELF) },
                )
            }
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

/** Your jobs: what on To do is given to this person, with how many of today's are done. */
@Composable
internal fun FamilyJobsCard(session: PageSession, list: FamilyListState, viewer: FamilyViewer, limit: Int) {
    if (list.phase !is NessieLoadPhase.Loaded) return
    val ticks = remember(list) { FamilyTicks(list) }
    fun mine(item: FamilyListItem) = item.task.text("assigneeUserId") == viewer.userId
    val now = Date()
    val today = FamilyDay.startOfDay(now)
    val done = list.ticked.count { mine(it) && FamilyDay.instant(it.task.text("updatedAt"))?.before(today) == false }
    val total = done + list.open.count(::mine)
    val rows = FamilyHomeItems.urgentFirst(
        FamilyHomeItems.inPlace(list.open, list.ticked, ticks.here).filter(::mine), limit, now)
    NessieSection(Modifier.testTag("family.home.jobs"), title = session.fam("home.jobs.title")) {
        if (total > 0) {
            NessiePageMargin {
                NessieProgressBar(
                    done.toFloat() / total, session.fam("home.jobs.progress", "done" to done, "total" to total),
                    tone = if (done == total) NessieTone.Success else NessieTone.Accent,
                )
            }
        }
        if (rows.isEmpty()) FamilyQuietLine(session.fam(if (total > 0) "home.jobs.allDone" else "home.jobs.empty"))
        rows.forEach { item ->
            key(item.id) {
                FamilyListItemRow(session, item, null, onToggle = { ticks.toggle(item) }, onOpen = { ticks.toggle(item) })
            }
        }
    }
    list.refusal?.let { FamilyRefusalLine(it) }
}

/**
 * Shopping or To do on Home: its first open items with one-tap ticks, a field to add, and the way
 * to the whole list. To do shows what is this person's or nobody's, urgent first.
 */
@Composable
internal fun FamilyHomeListCard(session: PageSession, state: FamilyListState, list: FamilyList, viewer: FamilyViewer) {
    val scope = rememberCoroutineScope()
    val ticks = remember(state) { FamilyTicks(state) }
    var draft by remember { mutableStateOf("") }
    val shopping = list.kind == FamilyListKind.Shopping
    val title = list.name.ifEmpty { session.fam(if (shopping) "home.lists.shopping" else "home.lists.toDo") }

    fun add() {
        val item = draft.trim()
        if (item.isEmpty()) return
        draft = ""
        state.add(item)
    }

    NessieSectionHeader(title, trailing = {
        NessieLink(session.fam("home.lists.open"), onClick = { session.open(FamilyPaths.list(list.id)) })
    })
    NessieSection(Modifier.testTag(if (shopping) "family.home.shopping" else "family.home.toDo")) {
        NessieLoadState(
            state.phase, skeleton = NessieSkeletonVariant.List, onRetry = { scope.launch { state.load() } },
        ) {
            val placed = FamilyHomeItems.inPlace(state.open, state.ticked, ticks.here)
            val rows = if (shopping) placed.take(FamilyHomeItems.PREVIEW_LIMIT) else FamilyHomeItems.urgentFirst(
                placed.filter { item -> item.task.text("assigneeUserId").let { it.isEmpty() || it == viewer.userId } },
                FamilyHomeItems.PREVIEW_LIMIT, Date())
            if (rows.isEmpty()) {
                FamilyQuietLine(session.fam(if (shopping) "home.lists.shoppingEmpty" else "home.lists.toDoEmpty"))
            }
            rows.forEach { item ->
                key(item.id) {
                    FamilyListItemRow(
                        session, item, null, onToggle = { ticks.toggle(item) },
                        onOpen = { session.open(FamilyPaths.list(list.id)) },
                    )
                }
            }
            FamilyAddItemField(session, draft, { draft = it }, session.fam("home.lists.add"), state.adding, ::add)
        }
    }
    state.refusal?.let { FamilyRefusalLine(it) }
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

    NessieSection(Modifier.testTag("family.home.addShopping")) {
        FamilyAddItemField(session, draft, { draft = it }, session.fam("home.lists.addChild"), state.adding, ::add)
        added?.takeIf { state.refusal == null }?.let {
            FamilyQuietLine(session.fam("home.lists.added", "title" to it), NessieTextRole.Footnote)
        }
    }
    state.refusal?.let { FamilyRefusalLine(it) }
}

package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import java.util.Date
import works.nessie.ui.*

/** One list's state on Home, read again with the page. */
@Composable
private fun rememberHomeList(session: PageSession, list: FamilyList, card: String, version: Int): FamilyListState {
    val scope = rememberCoroutineScope()
    val state = remember(session.route.owner, list.id, card) { FamilyListState(session, scope, list.id) }
    SideEffect { state.session = session }
    LaunchedEffect(state, version, LocalGrantRevision.current) { state.load() }
    return state
}

@Composable
private fun FamilyHomeItemsWaiting(session: PageSession, state: FamilyListState, title: String) {
    val scope = rememberCoroutineScope()
    FamilyHomeWaiting(session, title, state.phase is NessieLoadPhase.Failed) { scope.launch { state.load() } }
}

/**
 * The rows of one list, ticked through the Lists section's own state: a tick lands at once and the
 * item stays where it was, ticked, until Home opens again.
 */
@Composable
private fun FamilyHomeItems(
    session: PageSession, state: FamilyListState, items: List<FamilyListItem>, people: List<FamilyPerson>,
    listId: String, ticked: (String) -> Unit,
) {
    items.forEach { item ->
        key(item.id) {
            FamilyListItemRow(
                session, item, people.firstOrNull { it.id == item.task.text("assigneeUserId") },
                onToggle = {
                    if (!item.ticked) ticked(item.id)
                    state.toggle(item)
                },
                onOpen = { session.open(FamilyPaths.list(listId)) },
            )
        }
    }
}

/** Shopping or To do: the list's first items and, for Shopping, a field that adds to it. */
@Composable
internal fun FamilyHomeListPreview(session: PageSession, list: FamilyList, now: Date, version: Int) {
    val shopping = list.kind == FamilyListKind.Shopping
    val title = session.famHome(if (shopping) "home.lists.shopping" else "home.lists.toDo")
    val state = rememberHomeList(session, list, "preview", version)
    var tickedHere by remember(list.id) { mutableStateOf(emptySet<String>()) }
    var draft by remember(list.id) { mutableStateOf("") }
    val loaded = (state.phase as? NessieLoadPhase.Loaded)?.value
    if (loaded == null) {
        FamilyHomeItemsWaiting(session, state, title)
        return
    }
    val drawn = FamilyHomeRules.inPlace(state.open, state.ticked, tickedHere)
    val rows = if (shopping) drawn.take(FamilyHomeRules.LIST_PREVIEW)
        else FamilyHomeRules.toDoPicks(drawn, loaded.viewer.userId, now)

    FamilyHomeCard(
        title,
        trailing = {
            NessieLink(
                session.famHome(if (shopping) "home.lists.open" else "home.lists.all"),
                { session.open(if (shopping) FamilyPaths.list(list.id) else FamilyPaths.LISTS) })
        },
    ) {
        if (rows.isEmpty()) {
            NessieListRow(
                session.famHome(if (shopping) "home.lists.shoppingEmpty" else "home.lists.toDoEmpty"), titleLines = 3)
        }
        FamilyHomeItems(session, state, rows, loaded.people, list.id) { tickedHere = tickedHere + it }
        if (shopping) {
            FamilyAddItemField(
                session, draft, { draft = it }, placeholder = session.famHome("home.lists.add"),
                // The state sends what is typed in turn, so the field never waits.
                busy = false,
                add = {
                    val item = draft.trim()
                    if (item.isNotEmpty()) {
                        draft = ""
                        state.add(item)
                    }
                },
            )
        }
        state.refusal?.let { FamilyRefusalLine(it) }
    }
}

/** Your jobs: the To do items given to this person, with how many of today's are done. */
@Composable
internal fun FamilyHomeJobs(session: PageSession, list: FamilyList, limit: Int, now: Date, version: Int) {
    val state = rememberHomeList(session, list, "jobs", version)
    var tickedHere by remember(list.id) { mutableStateOf(emptySet<String>()) }
    val loaded = (state.phase as? NessieLoadPhase.Loaded)?.value
    if (loaded == null) {
        FamilyHomeItemsWaiting(session, state, session.famHome("home.jobs.title"))
        return
    }
    val viewer = loaded.viewer.userId
    val (done, total) = FamilyHomeRules.jobs(state.open, state.ticked, viewer, now)
    val drawn = FamilyHomeRules.inPlace(state.open, state.ticked, tickedHere)
        .filter { it.task.text("assigneeUserId") == viewer }
    val rows = FamilyHomeRules.byUrgency(drawn, now).take(limit)

    FamilyHomeCard(session.famHome("home.jobs.title")) {
        if (total == 0) {
            NessieListRow(session.famHome("home.jobs.empty"), titleLines = 3)
        } else {
            NessiePageMargin {
                NessieProgressBar(
                    done.toFloat() / total, session.famHome("home.jobs.progress", "done" to done, "total" to total))
            }
        }
        if (total > 0 && done == total) {
            NessiePageMargin { NessieNotice(session.famHome("home.jobs.allDone"), tone = NessieTone.Success) }
        }
        FamilyHomeItems(session, state, rows, emptyList(), list.id) { tickedHere = tickedHere + it }
        state.refusal?.let { FamilyRefusalLine(it) }
    }
}

/** A child's way to say what the family is out of: one field that adds to Shopping. */
@Composable
internal fun FamilyHomeAddShopping(session: PageSession, list: FamilyList) {
    val state = rememberHomeList(session, list, "add", 0)
    var draft by remember(list.id) { mutableStateOf("") }
    var added by remember(list.id) { mutableStateOf<String?>(null) }

    FamilyHomeCard(
        session.famHome("home.lists.shopping"),
        trailing = {
            NessieLink(session.famHome("home.lists.open"), { session.open(FamilyPaths.list(list.id)) })
        },
    ) {
        FamilyAddItemField(
            session, draft, { draft = it }, placeholder = session.famHome("home.lists.addChild"),
            // The state sends what is typed in turn, so the field never waits.
            busy = false,
            add = {
                val item = draft.trim()
                if (item.isNotEmpty() && state.phase is NessieLoadPhase.Loaded) {
                    draft = ""
                    added = item
                    state.add(item)
                }
            },
        )
        val refusal = state.refusal
        if (refusal != null) {
            FamilyRefusalLine(refusal)
        } else {
            added?.let {
                NessiePageMargin {
                    NessieNotice(session.famHome("home.lists.added", "title" to it), tone = NessieTone.Success)
                }
            }
        }
    }
}

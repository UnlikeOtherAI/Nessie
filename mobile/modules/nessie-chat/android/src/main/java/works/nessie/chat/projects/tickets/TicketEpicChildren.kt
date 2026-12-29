package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private data class EpicPages(
    val tickets: List<JSONObject>? = null, val next: String? = null, val loadedPages: Int = 0,
) {
    fun accept(page: JSONObject, after: String?): EpicPages {
        val kept = if (after == null) emptyList() else tickets.orEmpty()
        val seen = kept.map { it.id }.toMutableSet()
        val rows = kept + page.rows("data").filter { seen.add(it.id) }
        val cursor = page.obj("meta").let { meta ->
            meta.text("nextCursor").takeIf { it.isNotEmpty() && meta.optBoolean("hasMore") }
        }
        return EpicPages(rows, cursor, if (after == null) 1 else loadedPages + 1)
    }
}

/**
 * The tickets an epic holds (docs/standards/ticket-types-and-epics.md): one level deep, on its own
 * board. A ticket is added here or taken out, and each opens in the sheet's place.
 */
@Composable
internal fun TicketEpicChildren(store: TicketStore, epic: JSONObject, create: () -> Unit) {
    val session = store.session
    val scope = rememberCoroutineScope()
    var pages by remember(epic.id) { mutableStateOf(EpicPages()) }
    var paging by remember(epic.id) { mutableStateOf<NessiePagingState>(NessiePagingState.Finished) }
    var failed by remember(epic.id) { mutableStateOf(false) }
    val closed = TicketBoardModel.isArchived(epic)
    var adding by remember(epic.id, closed) { mutableStateOf(false) }
    var retries by remember(epic.id) { mutableIntStateOf(0) }
    val idle = store.editable && !store.writing
    val fail = session.ticket("taskDialog.epicChildrenError")
    val progress = epic.obj("progress")

    /** The epic's tickets in their saved order, 25 at a time, archived ones included. */
    suspend fun load(after: String?) {
        val revision = store.revision
        if (after != null && (paging == NessiePagingState.Loading || after != pages.next)) return
        failed = false
        paging = NessiePagingState.Loading
        // Replay the visible pages with fresh cursors after a move across a page boundary.
        val depth = if (after == null) maxOf(1, pages.loadedPages) else 1
        var refreshed = pages
        var cursor = after
        try {
            val path = "/api/v1/tasks/search?parentTaskId=${segment(epic.id)}&includeArchived=true&limit=25"
            for (step in 0 until depth) {
                val page = session.page(path + cursor?.let { "&cursor=${segment(it)}" }.orEmpty())
                if (!session.active() || revision != store.revision) return
                refreshed = refreshed.accept(page, cursor)
                if (refreshed.next == null || refreshed.next == cursor) break
                cursor = refreshed.next
            }
            pages = refreshed
            paging = if (pages.next == null) NessiePagingState.Finished else NessiePagingState.More
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (!session.active() || revision != store.revision) return
            val lost = (error as? PageFailure)?.code in setOf("HTTP_401", "HTTP_403", "HTTP_404", "HTTP_410")
            if (cursor == null || lost) {
                pages = EpicPages()
                failed = true
            } else {
                pages = refreshed
                paging = NessiePagingState.Failed(session.ticket("taskDialog.epicChildrenLoadError"))
            }
        }
    }
    // Read again whenever anything on the ticket changed.
    LaunchedEffect(epic.id, store.revision, retries) { load(after = null) }

    NessieSection(
        title = session.ticket("taskDialog.epicChildren"), footer = progressLine(session, progress),
    ) {
        val tickets = pages.tickets
        when {
            tickets == null && failed -> TicketFailure(session.ticket("taskDialog.epicChildrenLoadError")) { retries++ }
            tickets == null -> NessieSpinner()
            tickets?.isEmpty() == true -> NessieListRow(session.ticket("taskDialog.epicChildrenEmpty"))
        }
        val rows = tickets.orEmpty()
        rows.forEachIndexed { index, ticket ->
            key(ticket.id) {
                NessieSwipeRow(
                    trailing = if (idle) listOf(
                        NessieSwipeAction(
                            session.ticket("taskDialog.epicChildrenRemove"),
                            NessieIconName.LinkRemove, NessieTone.Danger,
                        ) { store.change(fail) { store.group(ticket.id, null) } },
                    ) else emptyList(),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        NessieListRow(
                            session.projTicketTitle(ticket), modifier = Modifier.weight(1f),
                            subtitle = projDetails(
                                ticket.text("key"), session.projStatusLabel(ticket.text("status")),
                                session.projTypeName(ticket.obj("type")),
                            ),
                            leading = projTicketMark(ticket), accessory = NessieRowAccessory.Chevron,
                            onClick = { store.onOpenTicket(ticket.id, store.projectId) },
                        )
                        if (store.editable) {
                            EpicChildMenu(store, epic, rows, index, idle && paging != NessiePagingState.Loading)
                        }
                    }
                }
            }
        }
        pages.next?.let { cursor ->
            NessieLoadMore(
                paging, onClick = { scope.launch { load(after = cursor) } },
                title = session.ticket("taskDialog.epicChildrenMore"),
            )
        }
        if (idle && !closed) {
            val plus = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent)
            NessieListRow(session.ticket("taskDialog.epicChildrenAdd"), leading = plus, onClick = create)
            val folder = NessieRowLeading.Icon(NessieIconName.FolderPlus, NessieTone.Accent)
            NessieListRow(
                session.ticket("taskDialog.epicChildrenAddExisting"), leading = folder, onClick = { adding = true },
            )
        }
    }
    if (adding) {
        val title = session.ticket("taskDialog.epicChildrenAddExisting")
        NessieSheet(title, true, { adding = false }, size = NessieSheetSize.Large) {
            TicketSearchResults(
                session, "isEpic=false&parentTaskId=none&boardId=${segment(store.boardId)}", setOf(epic.id),
            ) { ticket ->
                adding = false
                store.change(fail) { store.group(ticket.id, epic.id) }
            }
        }
    }
}

@Composable
private fun EpicChildMenu(
    store: TicketStore, epic: JSONObject, rows: List<JSONObject>, index: Int, idle: Boolean,
) {
    val session = store.session
    val ticket = rows[index]
    val name = session.projTicketTitle(ticket)
    val more = session.ticket("taskDialog.epicChildrenActions", "title" to name)
    fun move(first: String, second: String) {
        val change = TicketBoardMove.child(first, epic.id, second)
        store.change(session.proj("ticketGrouping.failed")) {
            session.exchange(change.path, "POST", change.body)
        }
    }
    val items = buildList {
        if (!TicketBoardModel.isArchived(epic)) {
            rows.getOrNull(index - 1)?.let { previous ->
                add(NessieMenuItem(
                    session.ticket("taskDialog.epicChildrenMoveUp", "title" to name), icon = NessieIconName.ArrowUp,
                    enabled = idle, onClick = { move(ticket.id, previous.id) },
                ))
            }
            // The next visible sibling goes first, even at a page boundary.
            rows.getOrNull(index + 1)?.let { next ->
                add(NessieMenuItem(
                    session.ticket("taskDialog.epicChildrenMoveDown", "title" to name), icon = NessieIconName.ArrowDown,
                    enabled = idle, onClick = { move(next.id, ticket.id) },
                ))
            }
        }
        add(NessieMenuItem(
            session.ticket("taskDialog.epicChildrenRemoveNamed", "title" to name), icon = NessieIconName.LinkRemove,
            destructive = true, enabled = idle,
            onClick = { store.change(session.ticket("taskDialog.epicChildrenError")) { store.group(ticket.id, null) } },
        ))
    }
    NessieMenu(
        listOf(items), label = more, modifier = Modifier.padding(end = NessieSpace.s8),
    ) {
        Box(
            Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
            contentAlignment = Alignment.Center,
        ) {
            NessieIcon(NessieIconName.More, size = NessieIconSize.Lg)
        }
    }
}

/** How far along the epic is, as the reader may count it; nothing before that is known. */
private fun progressLine(session: PageSession, progress: JSONObject): String? {
    if (!progress.has("total")) return null
    return session.ticket(
        "taskDialog.epicChildrenProgress", "done" to progress.optInt("done"), "count" to progress.optInt("total"),
    )
}

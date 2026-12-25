package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The tickets an epic holds (docs/standards/ticket-types-and-epics.md): one level deep, on its own
 * board. A ticket is added here or taken out, and each opens in the sheet's place.
 */
@Composable
internal fun TicketEpicChildren(store: TicketStore, epic: JSONObject, create: () -> Unit) {
    val session = store.session
    val scope = rememberCoroutineScope()
    var tickets by remember(epic.id) { mutableStateOf<List<JSONObject>?>(null) }
    var next by remember(epic.id) { mutableStateOf<String?>(null) }
    var failed by remember(epic.id) { mutableStateOf(false) }
    var adding by remember(epic.id) { mutableStateOf(false) }
    var retries by remember(epic.id) { mutableIntStateOf(0) }
    val idle = store.editable && !store.writing
    val fail = session.ticket("taskDialog.epicChildrenError")
    val progress = epic.obj("progress")

    /** The epic's tickets, newest page first: 25 at a time, archived ones included. */
    suspend fun load(more: Boolean) {
        val cursor = next?.takeIf { more }?.let { "&cursor=${segment(it)}" }.orEmpty()
        try {
            val path = "/api/v1/tasks/search?parentTaskId=${segment(epic.id)}&includeArchived=true&limit=25$cursor"
            val page = session.page(path)
            if (!session.active()) return
            val kept = if (more) tickets.orEmpty() else emptyList()
            val seen = kept.map { it.id }.toMutableSet()
            tickets = kept + page.rows("data").filter { seen.add(it.id) }
            next = page.obj("meta").let { meta -> meta.text("nextCursor").takeIf { meta.optBoolean("hasMore") } }
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (session.active()) failed = true
        }
    }
    // Read again whenever anything on the ticket changed.
    LaunchedEffect(store.revision, retries) { load(more = false) }

    NessieSection(
        title = session.ticket("taskDialog.epicChildren"), footer = progressLine(session, progress),
    ) {
        when {
            tickets == null && failed -> TicketFailure(session.ticket("taskDialog.epicChildrenLoadError")) { retries++ }
            tickets == null -> NessieSpinner()
            tickets?.isEmpty() == true -> NessieListRow(session.ticket("taskDialog.epicChildrenEmpty"))
        }
        tickets.orEmpty().forEach { ticket ->
            NessieSwipeRow(
                trailing = if (idle) listOf(
                    NessieSwipeAction(
                        session.ticket("taskDialog.epicChildrenRemove"), NessieIconName.LinkRemove, NessieTone.Danger,
                    ) { store.change(fail) { store.group(ticket.id, null) } },
                ) else emptyList(),
            ) {
                NessieListRow(
                    session.projTicketTitle(ticket),
                    subtitle = projDetails(
                        ticket.text("key"), session.projStatusLabel(ticket.text("status")),
                        session.projTypeName(ticket.obj("type")),
                    ),
                    leading = projTicketMark(ticket), accessory = NessieRowAccessory.Chevron,
                    onClick = { store.onOpenTicket(ticket.id, store.projectId) },
                )
            }
        }
        if (next != null) {
            NessieLoadMore(
                NessiePagingState.More, onClick = { scope.launch { load(more = true) } },
                title = session.ticket("taskDialog.epicChildrenMore"),
            )
        }
        if (idle) {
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

/** How far along the epic is, as the reader may count it; nothing before that is known. */
private fun progressLine(session: PageSession, progress: JSONObject): String? {
    if (!progress.has("total")) return null
    return session.ticket(
        "taskDialog.epicChildrenProgress", "done" to progress.optInt("done"), "count" to progress.optInt("total"),
    )
}

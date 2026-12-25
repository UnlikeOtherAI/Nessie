package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/**
 * A ticket opened by its id alone, as the web opens one over a conversation: the board's own sheet, in
 * the ticket's project when it has one. `/comms/tasks/<id>` shows it for a ticket no client has.
 */
@Composable
internal fun TicketByIdPage(session: PageSession, taskId: String) {
    val actions = rememberActions()
    val read = readPage("${session.route.owner} ticket $taskId", actions.version) {
        session.projObj("/api/v1/tasks/${segment(taskId)}")
    }
    var open by remember(taskId) { mutableStateOf(true) }
    val task = read.value
    NessieScreen(topBar = {
        PageTopBar(
            title = task?.text("title") ?: session.ticket("taskDialog.details"),
            leading = NessieBarLeading.Back { session.emit("back") },
        )
    }) {
        when {
            task != null -> NessieListRow(
                task.text("title"), accessory = NessieRowAccessory.Chevron, onClick = { open = true },
            )
            read.failed ->
                NessieErrorState(session.ticket("boardView.ticketLoadFailed"), onRetry = actions::refresh)
            else -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        }
    }
    if (open && task != null) {
        ProjectTicketSheet(
            session = session, projectId = task.text("projectId"), boardId = "", columns = emptyList(),
            taskId = taskId, canWrite = true,
            onClose = {
                open = false
                actions.refresh()
            },
            onOpenTicket = { id, _ ->
                open = false
                session.open("/comms/tasks/${segment(id)}")
            },
            onOpenRoute = { session.open(it) },
            onSaved = {
                open = false
                actions.refresh()
            },
        )
    }
}

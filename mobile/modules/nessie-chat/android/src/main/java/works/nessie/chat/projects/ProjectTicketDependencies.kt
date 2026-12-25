package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/**
 * *Depends on* and *Waiting for this ticket* in the ticket sheet
 * (docs/standards/ticket-numbers-and-dependencies.md). Adding and removing save at once, apart from
 * the ticket's own fields, and a refusal shows where it happened.
 *
 * `boardId` is what the search lists before anything is typed. `onOpen` gets a tapped ticket's id and
 * its project's; `onChanged` lets the cards behind the sheet be read again.
 */
@Composable
internal fun ProjectTicketDependencies(
    session: PageSession,
    taskId: String,
    projectId: String,
    boardId: String,
    canWrite: Boolean,
    onOpen: (String, String) -> Unit,
    onChanged: () -> Unit,
) {
    val path = "/api/v1/tasks/${segment(taskId)}/dependencies"
    val actions = rememberActions()
    var picking by remember(taskId) { mutableStateOf(false) }
    var written by remember(taskId) { mutableStateOf<JSONObject?>(null) }
    val read = readPage(taskId, actions.version) { session.projObj(path) }
    val value = written ?: read.value
    val dependencies = value?.rows("dependencies").orEmpty()
    val blocking = value?.rows("blocking").orEmpty()
    val failed = read.failed && value == null

    // A reader of a ticket with neither has nothing to learn here.
    if (canWrite || failed || dependencies.isNotEmpty()) {
        if (!picking) {
            actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        }
        NessieSection(title = session.proj("taskDependencies.title")) {
            when {
                failed -> NessieErrorState(
                    session.proj("taskDependencies.loadError"),
                    layout = NessieStateLayout.Inline,
                    onRetry = actions::refresh,
                )
                value == null -> NessieSpinner()
                else -> {
                    if (dependencies.isEmpty()) NessieListRow(session.proj("taskDependencies.empty"))
                    dependencies.forEach { ticket ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            DependencyRow(session, ticket, projectId, onOpen, Modifier.weight(1f))
                            if (canWrite) {
                                val spoken = ticket.text("key").ifEmpty { session.projTicketTitle(ticket) }
                                NessieIconButton(
                                    NessieIconName.Close,
                                    session.proj("taskDependencies.removeNamed", "title" to spoken),
                                    onClick = {
                                        actions.submitRecovering("remove-dependency", session::projDependencyFailure) {
                                            val removed = session.exchange("$path/${segment(ticket.id)}", "DELETE")
                                            written = removed.obj("data")
                                            onChanged()
                                        }
                                    },
                                    modifier = Modifier.padding(end = NessieSpace.s8),
                                    size = NessieButtonSize.Compact,
                                    enabled = actions.busy == null,
                                )
                            }
                        }
                    }
                    if (canWrite) {
                        NessieListRow(
                            session.proj("taskDependencies.add"),
                            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                            onClick = {
                                actions.clearError()
                                picking = true
                            },
                        )
                    }
                }
            }
        }
    }
    if (blocking.isNotEmpty()) {
        NessieSection(title = session.proj("taskDependencies.blocking")) {
            blocking.forEach { DependencyRow(session, it, projectId, onOpen) }
        }
    }

    NessieSheet(
        title = session.proj("taskDependencies.add"),
        isPresented = picking,
        onClose = {
            picking = false
            actions.clearError()
        },
        size = NessieSheetSize.Large,
    ) {
        ProjectTicketPicker(
            session = session,
            boardId = boardId,
            exclude = dependencies.map { it.id }.toSet() + taskId,
            waiting = blocking.map { it.id }.toSet(),
            busy = actions.busy != null,
            refusal = actions.error,
        ) { ticketId ->
            actions.submitRecovering("add-dependency", session::projDependencyFailure) {
                val body = JSONObject().put("dependsOnTaskIds", JSONArray().put(ticketId))
                written = session.exchange(path, "POST", body).obj("data")
                picking = false
                onChanged()
            }
        }
    }
}

@Composable
private fun DependencyRow(
    session: PageSession,
    ticket: JSONObject,
    projectId: String,
    onOpen: (String, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val column = session.projColumnName(
        JSONObject()
            .put("name", ticket.text("columnName"))
            .put("systemNameKey", ticket.text("columnSystemNameKey")),
    )
    val project = ticket.text("projectId")
    NessieListRow(
        session.projTicketTitle(ticket),
        modifier,
        subtitle = projDetails(
            ticket.text("key"),
            if (project != projectId) ticket.text("projectName") else "",
            column.ifEmpty { session.projStatusLabel(ticket.text("status")) },
            session.projTypeName(ticket.obj("type")),
        ),
        leading = projTicketMark(ticket),
        onClick = { onOpen(ticket.id, project) },
    )
}

/**
 * The search inside *Add dependency*: a title, a number or a key finds any ticket of the team.
 * `waiting` holds the tickets that already wait for this one, so adding one would make a circle:
 * said in its row, before it is tried.
 */
@Composable
private fun ProjectTicketPicker(
    session: PageSession,
    boardId: String,
    exclude: Set<String>,
    waiting: Set<String>,
    busy: Boolean,
    refusal: String?,
    onPick: (String) -> Unit,
) {
    var text by remember { mutableStateOf("") }
    var retries by remember { mutableIntStateOf(0) }
    var found by remember { mutableStateOf<List<JSONObject>?>(null) }
    var failed by remember { mutableStateOf(false) }
    val query = projTicketSearchText(text)
    val needsText = query == null && boardId.isEmpty()

    LaunchedEffect(text, retries) {
        if (needsText) return@LaunchedEffect
        // The search asks the server; a keystroke waits a moment for the next one.
        if (text.isNotEmpty()) delay(250)
        val filter = if (query == null) "boardId=${segment(boardId)}" else "query=${segment(query)}"
        try {
            found = session.projRows("/api/v1/tasks/search?limit=25&$filter")
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }

    NessiePageMargin {
        NessieSearchField(text, { text = it }, placeholder = session.proj("ticketPicker.search"))
    }
    if (refusal != null) {
        NessiePageMargin { NessieNotice(refusal, tone = NessieTone.Danger) }
    }
    val tickets = found?.filter { it.id !in exclude }
    when {
        needsText -> NessieEmptyState(session.proj("ticketPicker.typeToSearch"), icon = NessieIconName.Search)
        failed -> NessieErrorState(session.proj("ticketPicker.error"), onRetry = { failed = false; retries++ })
        tickets == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        tickets.isEmpty() -> NessieEmptyState(session.proj("taskDependencies.noMatches"), icon = NessieIconName.Search)
        else -> NessieSection {
            tickets.forEach { ticket ->
                val alreadyWaits = ticket.id in waiting
                NessieListRow(
                    session.projTicketTitle(ticket),
                    subtitle = projDetails(
                        ticket.text("key"),
                        if (alreadyWaits) {
                            session.proj("taskDependencies.alreadyWaits")
                        } else {
                            session.projStatusLabel(ticket.text("status"))
                        },
                        session.projTypeName(ticket.obj("type")),
                    ),
                    leading = projTicketMark(ticket),
                    onClick = if (alreadyWaits || busy) null else ({ onPick(ticket.id) }),
                )
            }
        }
    }
}

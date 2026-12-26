package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private data class SharedExtras(val team: JSONObject?, val people: List<JSONObject>)

/** The sheet's identity while a ticket that does not exist yet is being written. */
private const val NEW_TICKET = "new"

private val PRIORITIES = listOf("low", "medium", "high", "urgent")

/**
 * `/projects/shared-boards/:shareId` — a board another team shared: its tickets by column, opened, edited
 * with a version check and commented on as far as the share allows.
 */
@Composable
internal fun ProjectSharedBoardPage(session: PageSession, shareId: String) {
    val actions = rememberActions()
    val path = "/api/v1/tasks/shared-boards/${segment(shareId)}"
    var opened by remember(shareId) { mutableStateOf(session.uri.getQueryParameter("task").orEmpty()) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(shareId, actions.version) { session.projObj(path) }
    // The team's picture and comment authors' names are extras; the board stands without them.
    val extras = readPage("extras" to shareId, actions.version) {
        SharedExtras(
            session.projRows("/api/v1/tasks/shared-boards").firstOrNull { it.id == shareId }
                ?.optJSONObject("sourceTeam"),
            session.projRows("/api/v1/tasks/assignees"),
        )
    }
    // The source team works on this board meanwhile.
    RefreshVisiblePage(session, actions.busy != null, interval = 15_000L, refresh = actions::refresh)

    val board = read.value
    val tasks = board?.rows("tasks").orEmpty()
    val ticket = tasks.firstOrNull { it.id == opened }
    val canCreate = board?.optBoolean("canCreate") == true
    val title = board?.let { session.projBoardName(it) } ?: session.proj("boardSharing.received")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") }) },
        floating = if (canCreate) {
            { NessieFAB(NessieIconName.Plus, session.proj("boardView.newTask"), onClick = { opened = NEW_TICKET }) }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        when {
            board == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            board == null -> NessieErrorState(session.proj("boardSharing.unavailable"), onRetry = actions::refresh)
            else -> {
                NessiePageHeader(
                    title, subtitle = session.projShareAccessLabel(board.text("access")),
                    trailing = {
                        ProjectSharedTeamAvatars(
                            session, listOfNotNull(extras.value?.team), SharedTeamDirection.From,
                        )
                    },
                )
                SharedColumns(session, board, tasks) { opened = it }
                if (board.optBoolean("truncated")) {
                    NessiePageMargin { NessieNotice(session.proj("boardView.truncated")) }
                }
            }
        }
    }

    val shown = board != null && (ticket != null || opened == NEW_TICKET && canCreate)
    NessieSheet(
        ticket?.text("title") ?: session.proj("boardView.newTask"),
        isPresented = shown, onClose = { opened = "" }, size = NessieSheetSize.Large,
    ) {
        if (shown && board != null) {
            key(opened) {
                SharedTicketEditor(
                    session, path, board, ticket, extras.value?.people.orEmpty(), changed = actions::refresh,
                ) {
                    opened = ""
                    toast = NessieToast(session.proj("boardSettings.saved"))
                    actions.refresh()
                }
            }
        }
    }
}

@Composable
private fun SharedColumns(session: PageSession, board: JSONObject, tasks: List<JSONObject>, open: (String) -> Unit) {
    if (tasks.isEmpty()) {
        NessieEmptyState(session.proj("board.noCardsForAssignee"), icon = NessieIconName.Columns)
    }
    board.rows("columns").sortedBy { it.optDouble("position") }.forEach { column ->
        val held = tasks.filter { it.text("columnId") == column.id }
        if (held.isEmpty()) return@forEach
        NessieSection(title = session.projColumnName(column)) {
            held.forEach { task ->
                NessieListRow(
                    session.projTicketTitle(task),
                    subtitle = task.text("key").ifEmpty { null },
                    leading = projTicketMark(task),
                    accessory = NessieRowAccessory.Pill(
                        session.proj("taskDialog.priority.${task.text("priority")}"),
                        projStatusTone(task.text("priority")),
                    ),
                    onClick = { open(task.id) },
                )
            }
        }
    }
}

/** One ticket of a received board, or a new one. What may be typed is what the server said may be. */
@Composable
private fun SharedTicketEditor(
    session: PageSession, path: String, board: JSONObject, ticket: JSONObject?, people: List<JSONObject>,
    changed: () -> Unit, saved: () -> Unit,
) {
    val actions = rememberActions()
    val columns = board.rows("columns")
    // The version the person started from: a change made meanwhile refuses the save.
    val version = remember { ticket?.text("updatedAt").orEmpty() }
    var title by remember { mutableStateOf(ticket?.text("title").orEmpty()) }
    var detail by remember { mutableStateOf(ticket?.text("detail").orEmpty()) }
    var column by remember {
        mutableStateOf(ticket?.text("columnId") ?: columns.firstOrNull()?.id.orEmpty())
    }
    var priority by remember { mutableStateOf(ticket?.text("priority") ?: "medium") }
    val editable = ticket?.optBoolean("viewerCanEdit") ?: board.optBoolean("canCreate")
    val purpose = ticket?.text("purpose").orEmpty()

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        if (editable) {
            NessiePageMargin {
                NessieFormField(session.proj("taskDialog.title"), isRequired = true) {
                    NessieTextField(
                        title, { title = it }, session.proj("taskDialog.titlePlaceholder"), maxLength = 500,
                    )
                }
            }
        }
        if (purpose.isNotEmpty()) NessiePageMargin { NessieNotice(purpose) }
        if (editable) {
            NessiePageMargin {
                NessieFormField(session.proj("editDialog.description")) {
                    NessieTextArea(detail, { detail = it }, session.proj("taskDescription.placeholder"))
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskFields.column")) {
                    NessieSelect(
                        session.proj("taskFields.column"), value = column, onChange = { column = it },
                        options = columns.map { NessieOption(it.id, session.projColumnName(it)) },
                    )
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskDialog.priority.label")) {
                    NessieSelect(
                        session.proj("taskDialog.priority.label"), value = priority, onChange = { priority = it },
                        options = PRIORITIES.map { NessieOption(it, session.proj("taskDialog.priority.$it")) },
                    )
                }
            }
        } else if (ticket != null) {
            if (ticket.text("detail").isNotEmpty()) {
                NessiePageMargin { SharedMarkdown(session, ticket.text("detail")) }
            }
            NessieSection {
                val held = columns.firstOrNull { it.id == ticket.text("columnId") }
                NessieListRow(
                    session.proj("taskFields.column"),
                    accessory = NessieRowAccessory.Value(held?.let { session.projColumnName(it) }.orEmpty()),
                )
                NessieListRow(
                    session.proj("taskDialog.priority.label"),
                    accessory = NessieRowAccessory.Value(
                        session.proj("taskDialog.priority.${ticket.text("priority")}"),
                    ),
                )
            }
        }
        actions.error?.let { message -> NessiePageMargin { NessieNotice(message, tone = NessieTone.Danger) } }
        if (editable) {
            NessiePageMargin {
                NessieButton(
                    session.ticket("comments.save"),
                    onClick = {
                        val body = JSONObject().put("title", title.trim()).put("detail", detail)
                            .put("priority", priority).put("columnId", column)
                        if (ticket != null) {
                            body.put("ticket", JSONObject().put("id", ticket.id).put("updatedAt", version))
                        }
                        actions.submit("shared-save", session.proj("boardSharing.conflict")) {
                            try {
                                session.exchange(path, "POST", body)
                            } finally {
                                changed()
                            }
                            saved()
                        }
                    },
                    variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy != null,
                    enabled = title.isNotBlank() && column.isNotEmpty(),
                )
            }
        }
        if (ticket != null) {
            SharedTicketComments(
                session, "$path/tickets/${segment(ticket.id)}/comments", people,
                canComment = board.text("access") != "read" && ticket.text("archivedAt").isEmpty(),
            )
        }
    }
}

@Composable
private fun SharedMarkdown(session: PageSession, markdown: String) {
    val links = LocalUriHandler.current
    val blocks = remember(markdown) { DocsMarkdownReader.read(markdown).blocks }
    DocsBlocks(session, blocks) { destination ->
        // Only web addresses: the source team's own pages are not this team's to open.
        if (destination is DocsDestination.External && !session.follow(destination.href)) {
            links.openUri(destination.href)
        }
    }
}

/** The discussion on a received ticket: plain comments, without files, edits or other people's names. */
@Composable
private fun SharedTicketComments(
    session: PageSession, path: String, people: List<JSONObject>, canComment: Boolean,
) {
    val actions = rememberActions()
    var comments by remember(path) { mutableStateOf(emptyList<JSONObject>()) }
    var next by remember(path) { mutableStateOf("") }
    var failed by remember(path) { mutableStateOf(false) }
    var draft by remember(path) { mutableStateOf("") }

    suspend fun readFrom(cursor: String) {
        val from = if (cursor.isEmpty()) "" else "&cursor=${segment(cursor)}"
        val page = session.projObj("$path?limit=50$from")
        val rows = page.rows("comments")
        comments = if (cursor.isEmpty()) rows else comments + rows.filter { row -> comments.none { it.id == row.id } }
        next = page.text("nextCursor")
    }
    LaunchedEffect(path, actions.version) {
        failed = false
        try {
            readFrom("")
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.i("NessieProjects", "Comments were not read", error)
            failed = true
        }
    }

    NessieSection(title = session.proj("comments.title")) {
        if (failed && comments.isEmpty()) {
            NessieErrorState(session.ticket("comments.loadError"), onRetry = actions::refresh)
        } else {
            if (comments.isEmpty()) {
                NessieListRow(session.proj("comments.empty"), leading = NessieRowLeading.Icon(NessieIconName.Message))
            }
            comments.forEach { comment ->
                val author = comment.obj("author").text("userId")
                val name = people.firstOrNull { author.isNotEmpty() && it.id == author }?.text("displayName")
                    ?: session.proj("comments.person")
                Column(Modifier.padding(NessieSpace.s16)) {
                    NessieText(name, role = NessieTextRole.LabelStrong)
                    NessieText(
                        session.copy.date(comment.text("createdAt")),
                        role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
                    )
                    SharedMarkdown(session, comment.text("body"))
                }
            }
            if (next.isNotEmpty()) {
                NessieLoadMore(
                    NessiePagingState.More,
                    onClick = {
                        actions.submit("shared-more", session.ticket("comments.loadError")) { readFrom(next) }
                    },
                    title = session.ticket("comments.showMore"),
                )
            }
        }
        if (!canComment) {
            NessieListRow(session.ticket("comments.readOnly"), leading = NessieRowLeading.Icon(NessieIconName.Lock))
        }
    }
    actions.error?.let { message -> NessiePageMargin { NessieNotice(message, tone = NessieTone.Danger) } }
    if (canComment) {
        NessiePageMargin {
            NessieFormField(session.proj("comments.title")) {
                NessieTextArea(draft, { draft = it }, session.proj("comments.writePlaceholder"))
            }
        }
        NessiePageMargin {
            NessieButton(
                session.ticket("comments.post"),
                onClick = {
                    actions.submit("shared-comment", session.proj("comments.postError")) {
                        session.exchange(path, "POST", JSONObject().put("body", draft.trim()))
                        draft = ""
                        actions.refresh()
                    }
                },
                isLoading = actions.busy == "shared-comment", enabled = draft.isNotBlank(),
            )
        }
    }
}

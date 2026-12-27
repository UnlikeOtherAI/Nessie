package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectBoardData(
    val project: JSONObject,
    val boards: List<JSONObject>,
    val activeBoard: JSONObject?,
    val tasks: List<JSONObject>,
    val epics: List<JSONObject>,
    val truncated: Boolean,
    val canWrite: Boolean,
    val ticketWork: JSONObject,
    val people: List<JSONObject>,
    val types: List<JSONObject>,
    val sources: List<JSONObject>,
    val fields: List<JSONObject>,
)

private suspend fun readBoard(session: PageSession, projectId: String, boardId: String): ProjectBoardData {
    val seg = segment(projectId)
    val entry = session.projObj("/api/v1/tasks/projects/$seg")
    if (entry.text("access") == "limited") {
        NativeReadCache.shared.evictSubtree(session.cacheScope, "/api/v1/tasks/projects/$seg")
    }
    val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
    val boards = session.projRows("/api/v1/tasks/projects/$seg/boards")
    val chosen = boards.firstOrNull { it.id == boardId }
        ?: boards.firstOrNull { it.optBoolean("isDefault") }
        ?: boards.firstOrNull()
    val people = session.projRows("/api/v1/tasks/assignees")
    val archived = project.text("archivedAt").isNotEmpty()
    val canWrite = !archived && (project.optBoolean("viewerCanWrite") || entry.text("access") == "full")
    var cards = JSONObject()
    var work = JSONObject()
    var types = emptyList<JSONObject>()
    var sources = emptyList<JSONObject>()
    if (chosen != null) {
        val path = "/api/v1/tasks/projects/$seg/boards/${segment(chosen.id)}"
        cards = session.projObj("$path/tasks")
        work = readTicketWork(session, seg, chosen.id)
        if (canWrite) types = session.projObj("$path/types").rows("types")
        sources = session.projBoardSources(projectId, chosen.id)
    }
    val tasks = cards.rows("tasks")
    // A reader who cannot change the board filters by the types its cards wear.
    if (types.isEmpty()) types = tasks.mapNotNull { it.optJSONObject("type") }.distinctBy { it.id }
    // A board without its fields still shows its tickets.
    val fields = try {
        session.projRows("/api/v1/tasks/projects/$seg/fields")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Log.i("NessieProjects", "The board's card fields were not read", error)
        emptyList()
    }
    return ProjectBoardData(
        project, boards, chosen, tasks, cards.rows("epics"), cards.optBoolean("truncated"), canWrite,
        work, people, types, sources, fields,
    )
}

/**
 * `/projects/:projectId/board` — the board: its switcher, the columns with their epics, the lines and
 * list views, filters that live in the address, moves with an exact place, and the ticket sheet.
 */
@Composable
internal fun ProjectBoardPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val requested = TicketBoardAddress.of(session.uri)
    var address by remember(projectId) { mutableStateOf(requested) }
    var selectedColumnId by remember(projectId) { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var activeTaskId by remember(projectId) { mutableStateOf<String?>(requested.task.ifEmpty { null }) }
    var showCreateTask by remember { mutableStateOf(false) }
    var creatingInEpic by remember { mutableStateOf<String?>(null) }
    var draft by remember { mutableStateOf<TicketBoardAddress?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    fun apply(next: TicketBoardAddress) {
        if (next == address) return
        if (next.board != address.board) selectedColumnId = ""
        address = next
        session.open(next.path(projectId))
    }
    // A link to this board while it is open brings its own choices and ticket.
    LaunchedEffect(requested) {
        address = requested
        if (requested.task.isNotEmpty()) activeTaskId = requested.task
    }
    fun openTask(id: String?) {
        activeTaskId = id
        apply(address.copy(task = id.orEmpty()))
    }

    val read = readPage(projectId to address.board, actions.version) {
        readBoard(session, projectId, address.board)
    }
    if (!read.accessLost) {
        InboxLive(session, "board:$projectId:${address.board}", 60_000L, read.loading) { actions.refresh() }
    }
    val data = read.value
    // Again after each read, so work assigned while the board stays open is taken too.
    LaunchedEffect(read.value) {
        if (read.value != null && !read.loading) {
            session.projClearAttention(projectId, ProjectAttentionKind.AssignedWork)
        }
    }
    val activeBoard = data?.activeBoard
    val title = activeBoard?.let { session.projBoardName(it) }
        ?.ifEmpty { session.proj("navigation.tileLabels.board") }
        ?: session.proj("navigation.tileLabels.board")
    val model = data?.let { held ->
        val typeIds = held.types.map { it.id }
        val needle = query.trim().lowercase()
        val visible = held.tasks.filter { task ->
            TicketBoardModel.matches(task, address, session.route.user, typeIds) && (
                needle.isEmpty() || listOf(
                    task.text("title"), task.text("key"), task.text("detail"),
                    task.obj("externalLink").text("externalKey"),
                ).any { it.lowercase().contains(needle) }
                )
        }
        TicketBoardModel(
            held.activeBoard?.rows("columns").orEmpty(), held.tasks, held.epics, visible,
            session.proj("task.untitled"),
        )
    }

    /** A move shows where the server put the ticket, and a refusal says so and reads the board again. */
    fun move(change: TicketBoardMove) {
        actions.submitRecovering("move-ticket", {
            actions.refresh()
            session.ticketFailure(it, session.proj("common.forms.actionFailed"))
        }) {
            session.exchange(change.path, "POST", change.body)
            toast = NessieToast(session.proj("boardSettings.saved"))
            actions.refresh()
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            val barActions = if (activeBoard != null) {
                listOf(
                    NessieBarAction(NessieIconName.Filter, session.ticket("boardView.configure")) { draft = address },
                    NessieBarAction(NessieIconName.Settings, session.proj("boardSettings.title")) {
                        session.open(projBoardSettingsPath(projectId, activeBoard.id))
                    },
                )
            } else {
                emptyList()
            }
            val menu = if (data != null && activeBoard != null) {
                ProjectBoardMenu(session, actions, projectId, activeBoard.id, data.canWrite) {
                    toast = NessieToast(it)
                }.items(data.project.optInt("memberCount"), activeBoard.rows("columns"), data.sources)
            } else {
                emptyList()
            }
            PageTopBar(
                title, leading = NessieBarLeading.Back { session.emit("back") }, actions = barActions,
                overflow = listOf(menu).filter { it.isNotEmpty() },
            )
        },
        floating = if (data?.canWrite == true && activeBoard != null) {
            {
                NessieFAB(NessieIconName.Plus, session.proj("boardView.newTask"), onClick = { showCreateTask = true })
            }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Board)
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.title"))
        }
        when {
            read.loading && data == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            data == null || model == null -> NessieErrorState(
                session.proj("boardView.refreshFailed"), onRetry = actions::refresh,
            )
            else -> {
                if (data.boards.size > 1) {
                    NessieTabStrip(
                        value = activeBoard?.id.orEmpty(),
                        onChange = { apply(address.copy(board = it, type = "all")) },
                        tabs = data.boards.map { NessieTab(it.id, session.projBoardName(it)) },
                    )
                }
                if (read.failed) {
                    NessieErrorState(
                        session.proj("board.refreshWarning"), layout = NessieStateLayout.Inline,
                        onRetry = actions::refresh,
                    )
                }
                if (data.project.text("archivedAt").isNotEmpty()) {
                    NessiePageMargin { NessieNotice(session.proj("shell.projects.archiveNotice")) }
                }
                if (data.truncated) NessiePageMargin { WorkNote(session.proj("boardView.truncated")) }
                if (activeBoard == null || model.columns.isEmpty()) {
                    NessieEmptyState(
                        session.proj("board.noColumns"), message = session.proj("board.noColumnsDescription"),
                        icon = NessieIconName.Columns,
                    ) {
                        if (data.canWrite && activeBoard != null) {
                            NessieButton(session.proj("board.addColumns"), onClick = {
                                session.open("${projBoardSettingsPath(projectId, activeBoard.id)}?tab=columns")
                            })
                        }
                    }
                } else if (filteredOut(address, data.tasks, model)) {
                    BoardFilteredEmpty(session, address, ::apply)
                } else {
                    val rows = TicketBoardRows(
                        session, model, data.ticketWork, data.canWrite, activeBoard.text("managedSourceId"),
                        data.fields, data.people,
                        filtered = address.assignee != "all" || address.type != "all",
                        compact = address.view == "lines", open = { openTask(it) }, move = ::move,
                        addToEpic = { epic ->
                            creatingInEpic = epic
                            showCreateTask = true
                        },
                    )
                    if (address.view == "list") {
                        TicketBoardList(rows, address.archived)
                    } else {
                        BoardColumns(session, data, model, rows, address.archived, selectedColumnId) {
                            selectedColumnId = it
                        }
                    }
                }
            }
        }
    }

    draft?.let { held ->
        if (data != null && model != null) {
            NessieSheet(
                session.ticket("boardView.configure"), true, onClose = { draft = null },
                confirm = NessieSheetAction(session.proj("common.done"), onClick = {
                    draft = null
                    apply(held)
                }),
            ) {
                TicketBoardFilters(session, model, data.people, data.types, held) { draft = it }
            }
        }
    }

    val columns = activeBoard?.rows("columns").orEmpty()
    if (showCreateTask && activeBoard != null) {
        ProjectTicketSheet(
            session = session,
            projectId = projectId,
            boardId = activeBoard.id,
            columns = columns,
            taskId = null,
            canWrite = true,
            onClose = {
                creatingInEpic = null
                showCreateTask = false
            },
            inEpic = creatingInEpic.orEmpty(),
            onSaved = {
                creatingInEpic = null
                showCreateTask = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            },
        )
    }
    activeTaskId?.let { tid ->
        ProjectTicketSheet(
            session = session,
            projectId = projectId,
            boardId = activeBoard?.id.orEmpty(),
            columns = columns,
            taskId = tid,
            canWrite = data?.canWrite == true,
            onClose = {
                openTask(null)
                actions.refresh()
            },
            onOpenTicket = { id, project ->
                if (project.isEmpty() || project == projectId) {
                    openTask(id)
                } else {
                    activeTaskId = null
                    session.open("${projPath(project, "board")}?task=${segment(id)}")
                }
            },
            onOpenRoute = session::open,
            onCreateInEpic = { epic ->
                // A ticket made inside an epic opens its own sheet once the epic's has closed.
                creatingInEpic = epic
                openTask(null)
                showCreateTask = true
            },
            onDependenciesChanged = actions::refresh,
            onSaved = {
                openTask(null)
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            },
        )
    }
}

/** The columns one under another, with a strip that narrows to one, and the Archived one last. */
@Composable
private fun BoardColumns(
    session: PageSession, data: ProjectBoardData, model: TicketBoardModel, rows: TicketBoardRows,
    showArchived: Boolean, selected: String, select: (String) -> Unit,
) {
    fun count(columnId: String) = model.items(columnId).sumOf { it.taskIds.size }
    NessieChipStrip {
        NessieChip(
            session.proj("linearBoards.all"), isSelected = selected.isEmpty(),
            count = model.visible.count { !TicketBoardModel.isArchived(it) }, onClick = { select("") },
        )
        model.columns.forEach { column ->
            NessieChip(
                session.projColumnName(column), isSelected = selected == column.id, count = count(column.id),
                onClick = { select(column.id) },
            )
        }
    }
    model.columns.filter { selected.isEmpty() || it.id == selected }.forEach { column ->
        key(column.id) {
            NessieSectionHeader(session.projColumnName(column), count = count(column.id))
            if (data.canWrite) {
                val pickups = data.ticketWork.rows("pickups").filter { it.text("columnId") == column.id }
                TicketColumnStarts(session, pickups)
            }
            rows.ColumnRows(column.id)
        }
    }
    if (showArchived && selected.isEmpty()) {
        NessieSectionHeader(session.ticket("boardView.archivedColumn"), count = model.archived.size)
        NessieSection {
            if (model.archived.isEmpty()) {
                NessieListRow(
                    session.proj("board.noCancelledOrFailedWork"),
                    leading = NessieRowLeading.Icon(NessieIconName.Inbox),
                )
            }
            model.archived.forEach { task -> key(task.id) { rows.TicketRow(task) } }
        }
    }
}

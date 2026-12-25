package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class BacklogData(
    val iterations: List<JSONObject>,
    val tasks: List<JSONObject>,
    val board: JSONObject?,
    val canWrite: Boolean,
) {
    val planning get() = iterations.filter { it.text("status") != "completed" }
    val completed get() = iterations.filter { it.text("status") == "completed" }
    val backlog get() = tasks.filter { it.text("iterationId").isEmpty() }
}

/** `/projects/:projectId/backlog`: the sprints being planned, the backlog, and the sprints delivered. */
@Composable
internal fun ProjectBacklogPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val writer = remember(projectId) { ProjectWriter(session, projectId, actions) }
    var editing by remember { mutableStateOf<SprintForm?>(null) }
    var filling by remember { mutableStateOf<String?>(null) }
    var acting by remember { mutableStateOf<String?>(null) }
    var deleting by remember { mutableStateOf<JSONObject?>(null) }
    var creatingTicket by remember { mutableStateOf(false) }

    val read = readPage(projectId, actions.version) {
        val entry = session.projObj(writer.path)
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        val iterations = session.projRows("${writer.path}/iterations")
        val boards = session.projRows("${writer.path}/boards")
        val tasks = session.projRows("/api/v1/tasks?project=${segment(projectId)}")
            .filter { it.text("archivedAt").isEmpty() && it.text("status") != "archived" }
        val writable = project.optBoolean("viewerCanWrite") || entry.text("access") == "full"
        BacklogData(
            iterations, tasks, boards.firstOrNull { it.optBoolean("isDefault") } ?: boards.firstOrNull(),
            canWrite = writable && project.text("archivedAt").isEmpty(),
        )
    }
    val data = read.value
    val openTicket: (String) -> Unit = { id -> session.open("${projPath(projectId, "board")}?task=${segment(id)}") }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("navigation.tileLabels.backlog"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = writer.toast,
        onDismissToast = { writer.toast = null },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Backlog)
        if (data == null) {
            if (read.failed) {
                NessieErrorState(session.proj("backlog.error"), onRetry = actions::refresh)
            } else {
                NessieSkeleton(variant = NessieSkeletonVariant.List)
            }
            return@NessieScreen
        }
        val row: @Composable (JSONObject) -> Unit = { task ->
            NessieListRow(
                session.projTicketTitle(task),
                subtitle = projDetails(task.text("key"), session.projWaitingFor(task)).ifEmpty { null },
                meta = projPoints(task).ifEmpty { null },
                leading = projTicketMark(task),
                accessory = NessieRowAccessory.Pill(
                    session.projStatusLabel(task.text("status")), projStatusTone(task.text("status")),
                ),
                onClick = { if (data.canWrite) acting = task.id else openTicket(task.id) },
            )
        }
        if (data.planning.isEmpty()) {
            NessieSection(title = session.proj("backlog.sprints")) {
                NessieEmptyState(session.proj("backlog.noSprints"), icon = NessieIconName.Calendar)
            }
        }
        data.planning.forEach { sprint ->
            ProjectSprint(
                writer, sprint, data.tasks.filter { it.text("iterationId") == sprint.id }, data.canWrite, row,
                onEdit = { editing = SprintForm(sprint) },
                onFill = { filling = sprint.id },
                onDelete = { deleting = sprint },
            )
        }
        if (data.canWrite) {
            NessieSection {
                NessieListRow(
                    session.proj("backlog.addSprint"),
                    leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                    onClick = { editing = SprintForm() },
                )
            }
        }
        NessieSection(title = session.proj("backlog.title", "count" to data.backlog.size)) {
            if (data.canWrite && data.board != null) {
                NessieListRow(
                    session.proj("boardView.newTask"),
                    leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                    onClick = { creatingTicket = true },
                )
            }
            data.backlog.forEach { row(it) }
            if (data.backlog.isEmpty()) {
                NessieEmptyState(session.proj("backlog.noTasksInSprint"), icon = NessieIconName.Checklist)
            }
        }
        if (data.completed.isNotEmpty()) {
            NessieSection(title = session.proj("backlog.completed")) {
                data.completed.forEach { sprint ->
                    NessieListRow(
                        sprint.text("name"),
                        subtitle = session.proj(
                            "backlog.pointsDelivered",
                            "done" to sprint.optInt("pointsDone"), "total" to sprint.optInt("pointsTotal"),
                        ),
                    )
                }
            }
        }
    }

    NessieSheet(
        session.proj(if (editing?.id.isNullOrEmpty()) "backlog.addSprint" else "backlog.editSprint"),
        isPresented = editing != null,
        onClose = { editing = null },
        size = NessieSheetSize.Large,
    ) {
        editing?.let { form -> ProjectSprintForm(writer, form) { editing = null } }
    }
    NessieSheet(
        session.proj("backlog.addTickets"),
        isPresented = filling != null,
        onClose = { filling = null },
        size = NessieSheetSize.Large,
    ) {
        val sprintId = filling
        if (sprintId != null && data != null) {
            ProjectSprintTickets(
                writer, sprintId, data.backlog.filter { it.obj("type").text("role") != "epic" },
            ) { filling = null }
        }
    }
    val task = data?.tasks?.firstOrNull { it.id == acting }
    NessieSheet(
        task?.let { session.projTicketTitle(it) }.orEmpty(),
        isPresented = task != null,
        onClose = { acting = null },
        size = NessieSheetSize.Large,
    ) {
        if (task != null && data != null) {
            ProjectBacklogTicket(writer, task, data.planning) {
                acting = null
                openTicket(task.id)
            }
        }
    }
    NessieConfirm(
        isPresented = deleting != null,
        title = session.proj("backlog.deleteSprintTitle", "name" to deleting?.text("name").orEmpty()),
        message = session.proj("backlog.deleteSprintBody"),
        confirmTitle = session.proj("backlog.delete"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            val id = deleting?.id.orEmpty()
            if (id.isNotEmpty()) {
                writer.change("delete-sprint", session.proj("common.forms.actionFailed")) {
                    session.exchange("/api/v1/tasks/iterations/${segment(id)}", "DELETE")
                }
            }
        },
        onDismiss = { deleting = null },
    )
    val board = data?.board
    if (creatingTicket && board != null) {
        ProjectTicketSheet(
            session = session,
            projectId = projectId,
            boardId = board.id,
            columns = board.rows("columns"),
            taskId = null,
            canWrite = true,
            onClose = { creatingTicket = false },
            onSaved = {
                creatingTicket = false
                actions.refresh()
            },
        )
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectOverviewData(
    val project: JSONObject,
    val boards: List<JSONObject>,
    val dashboards: List<JSONObject>,
    val tasks: List<JSONObject>,
    val readiness: JSONObject,
)

@Composable
internal fun ProjectOverviewPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    val read = readPage(projectId, actions.version) {
        val entry = session.projObj("/api/v1/tasks/projects/$seg")
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        val boards = runCatching { session.projRows("/api/v1/tasks/projects/$seg/boards") }.getOrDefault(emptyList())
        val dashes = runCatching { session.projRows("/api/v1/integrations/dashboards?projectId=$seg") }
            .getOrDefault(emptyList())
        val tasks = runCatching { session.projRows("/api/v1/tasks?project=$seg") }.getOrDefault(emptyList())
        val readiness = runCatching { session.projObj("/api/v1/tasks/projects/$seg/quality-readiness") }
            .getOrDefault(JSONObject())
        ProjectOverviewData(project, boards, dashes, tasks, readiness)
    }

    val title = read.value?.project?.text("name").orEmpty()
        .ifEmpty { session.proj("shell.projectSections.overview") }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Overview)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("directory.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                val project = data.project
                val openCount = data.tasks.count {
                    it.text("status") != "done" && it.text("archivedAt").isEmpty()
                }
                val doneCount = data.tasks.count { it.text("status") == "done" }

                NessiePageHeader(
                    title,
                    subtitle = project.text("description").ifEmpty { null },
                    eyebrow = project.text("abbreviation").ifEmpty { null },
                    trailing = { ProjectSharedTeamAvatars(session, project.rows("sharedTeams")) },
                )
                if (project.text("archivedAt").isNotEmpty()) {
                    NessiePageMargin {
                        NessieNotice(session.proj("shell.projects.archived"), tone = NessieTone.Warning)
                    }
                }
                NessiePageMargin {
                    NessieStatGrid {
                        NessieStatTile(session.proj("navigation.tileLabels.board"), data.boards.size.toString())
                        NessieStatTile(
                            session.proj("navigation.tileLabels.backlog"),
                            openCount.toString(),
                            tone = NessieTone.Info,
                        )
                        NessieStatTile(
                            session.projStatusLabel("done"),
                            doneCount.toString(),
                            tone = NessieTone.Success,
                        )
                        NessieStatTile(
                            session.proj("navigation.tileLabels.dashboards"),
                            data.dashboards.size.toString(),
                        )
                    }
                }
                if (data.readiness.obj("kickoff").text("agentId").isNotEmpty()) {
                    NessiePageMargin { ProjectKickoffCard(session, projectId, data.readiness, actions) }
                }
                ProjectNeedsActionSection(session, data.readiness.rows("needsAction"))
                NessieSection(title = session.proj("navigation.tileLabels.board")) {
                    if (data.boards.isEmpty()) {
                        NessieEmptyState(session.proj("board.noColumns"), icon = NessieIconName.Columns)
                    } else {
                        data.boards.forEach { board ->
                            NessieListRow(
                                session.projBoardName(board),
                                subtitle = session.projCount("boardDirectory.columnCount", board.rows("columns").size),
                                leading = NessieRowLeading.Icon(NessieIconName.Columns, NessieTone.Accent),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    session.open("${projPath(projectId, "board")}?board=${segment(board.id)}")
                                },
                            )
                        }
                    }
                }
                if (data.dashboards.isNotEmpty()) {
                    NessieSection(title = session.proj("navigation.tileLabels.dashboards")) {
                        data.dashboards.forEach { dash ->
                            NessieListRow(
                                dash.text("title"),
                                leading = NessieRowLeading.Icon(NessieIconName.Dashboard, NessieTone.Info),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open("${projPath(projectId, "dashboards")}/${segment(dash.id)}") },
                            )
                        }
                    }
                }
                NessieSection(title = session.proj("projectSettings.sections")) {
                    NessieListRow(
                        session.proj("navigation.tileLabels.docs"),
                        leading = NessieRowLeading.Icon(NessieIconName.Document),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open(projPath(projectId, "docs")) },
                    )
                    NessieListRow(
                        session.proj("tables.list.label"),
                        leading = NessieRowLeading.Icon(NessieIconName.Database),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("${projPath(projectId, "docs")}/tables") },
                    )
                    NessieListRow(
                        session.proj("navigation.tileLabels.insights"),
                        leading = NessieRowLeading.Icon(NessieIconName.BarChart),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open(projPath(projectId, "insights")) },
                    )
                    NessieListRow(
                        session.proj("navigation.tileLabels.settings"),
                        leading = NessieRowLeading.Icon(NessieIconName.Settings),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open(projPath(projectId, "settings")) },
                    )
                }
            }
        }
    }
}

private data class ProjectBoardData(
    val project: JSONObject,
    val boards: List<JSONObject>,
    val activeBoard: JSONObject?,
    val tasks: List<JSONObject>,
    val canWrite: Boolean,
)

@Composable
internal fun ProjectBoardPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    val initialBoard = session.uri.getQueryParameter("board").orEmpty()
    val initialTicket = session.uri.getQueryParameter("task")
        ?: session.uri.getQueryParameter("ticket").orEmpty()
    var selectedBoardId by remember(projectId) { mutableStateOf(initialBoard) }
    var selectedColumnId by remember(projectId) { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var activeTaskId by remember(projectId) { mutableStateOf<String?>(initialTicket.ifEmpty { null }) }
    var showCreateTask by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId to selectedBoardId, actions.version) {
        val entry = session.projObj("/api/v1/tasks/projects/$seg")
        if (entry.text("access") == "limited") {
            NativeReadCache.shared.evictSubtree(session.cacheScope, "/api/v1/tasks/projects/$seg")
        }
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        val boards = session.projRows("/api/v1/tasks/projects/$seg/boards")
        val chosen = boards.firstOrNull { it.id == selectedBoardId }
            ?: boards.firstOrNull { it.optBoolean("isDefault") }
            ?: boards.firstOrNull()
        val tasks = if (chosen != null) {
            session.projRows("/api/v1/tasks/projects/$seg/boards/${segment(chosen.id)}/tasks")
        } else {
            emptyList()
        }
        val archived = project.text("archivedAt").isNotEmpty()
        val canWrite = !archived && (project.optBoolean("viewerCanWrite") || entry.text("access") == "full")
        ProjectBoardData(project, boards, chosen, tasks, canWrite)
    }
    if (!read.accessLost) InboxLive(session, "board:$projectId:$selectedBoardId", 60_000L, read.loading) { actions.refresh() }

    val activeBoard = read.value?.activeBoard
    val title = activeBoard?.let { session.projBoardName(it) }
        ?.ifEmpty { session.proj("navigation.tileLabels.board") }
        ?: session.proj("navigation.tileLabels.board")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            val barActions = if (activeBoard != null) {
                listOf(
                    NessieBarAction(NessieIconName.Settings, session.proj("boardSettings.title")) {
                        session.open(projBoardSettingsPath(projectId, activeBoard.id))
                    },
                )
            } else {
                emptyList()
            }
            NessieTopBar(
                title,
                leading = NessieBarLeading.Back { session.emit("back") },
                actions = barActions,
            )
        },
        floating = if (read.value?.canWrite == true && activeBoard != null) {
            {
                NessieFAB(NessieIconName.Plus, session.proj("boardView.newTask"), onClick = {
                    showCreateTask = true
                })
            }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Board)
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.title"))
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("boardView.refreshFailed"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                if (data.boards.size > 1) {
                    NessieTabStrip(
                        value = data.activeBoard?.id.orEmpty(),
                        onChange = { next ->
                            selectedBoardId = next
                            selectedColumnId = ""
                        },
                        tabs = data.boards.map { NessieTab(it.id, session.projBoardName(it)) },
                    )
                }
                val columns = data.activeBoard?.rows("columns").orEmpty()
                if (columns.isNotEmpty()) {
                    NessieChipStrip {
                        NessieChip(
                            session.proj("linearBoards.all"),
                            isSelected = selectedColumnId.isEmpty(),
                            count = data.tasks.size,
                            onClick = { selectedColumnId = "" },
                        )
                        columns.forEach { col ->
                            val count = data.tasks.count { it.text("columnId") == col.id }
                            NessieChip(
                                session.projColumnName(col),
                                isSelected = selectedColumnId == col.id,
                                count = count,
                                onClick = { selectedColumnId = col.id },
                            )
                        }
                    }
                }
                val needle = query.trim().lowercase()
                val visible = data.tasks.filter { task ->
                    val colOk = selectedColumnId.isEmpty() || task.text("columnId") == selectedColumnId
                    val searchOk = needle.isEmpty()
                        || task.text("title").lowercase().contains(needle)
                        || task.text("key").lowercase().contains(needle)
                    colOk && searchOk
                }
                if (visible.isEmpty()) {
                    NessieEmptyState(session.proj("common.pagination.empty"), icon = NessieIconName.Checklist)
                } else if (selectedColumnId.isEmpty() && columns.isNotEmpty()) {
                    columns.forEach { col ->
                        val colTasks = visible.filter { it.text("columnId") == col.id }
                        if (colTasks.isNotEmpty()) {
                            NessieSection(title = "${session.projColumnName(col)} (${colTasks.size})") {
                                colTasks.forEach { task ->
                                    ProjectBoardTaskRow(session, task) { activeTaskId = task.id }
                                }
                            }
                        }
                    }
                } else {
                    NessieSection {
                        visible.forEach { task ->
                            ProjectBoardTaskRow(session, task) { activeTaskId = task.id }
                        }
                    }
                }
            }
        }
    }

    val columns = activeBoard?.rows("columns").orEmpty()
    val canWrite = read.value?.canWrite == true
    if (showCreateTask && activeBoard != null) {
        ProjectTicketSheet(
            session = session,
            projectId = projectId,
            boardId = activeBoard.id,
            columns = columns,
            taskId = null,
            canWrite = true,
            onClose = { showCreateTask = false },
            onSaved = {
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
            canWrite = canWrite,
            onClose = { activeTaskId = null },
            onOpenTicket = { id, project ->
                if (project.isEmpty() || project == projectId) {
                    activeTaskId = id
                } else {
                    activeTaskId = null
                    session.open("${projPath(project, "board")}?task=${segment(id)}")
                }
            },
            onDependenciesChanged = actions::refresh,
            onSaved = {
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            },
        )
    }
}

@Composable
private fun ProjectBoardTaskRow(session: PageSession, task: JSONObject, onClick: () -> Unit) {
    val priority = task.text("priority")
    val detail = projDetails(
        task.text("key"),
        task.obj("assignee").text("displayName").ifEmpty { task.text("assigneeName") },
        task.optInt("storyPoints").takeIf { it > 0 }?.let { "$it pts" }.orEmpty(),
        session.projTypeName(task.obj("type")),
        session.projWaitingFor(task),
    )
    NessieListRow(
        session.projTicketTitle(task),
        subtitle = detail.ifEmpty { null },
        leading = projTicketMark(task),
        accessory = if (priority.isEmpty()) {
            NessieRowAccessory.Chevron
        } else {
            NessieRowAccessory.Pill(session.projPriorityLabel(priority), projStatusTone(priority))
        },
        onClick = onClick,
    )
}

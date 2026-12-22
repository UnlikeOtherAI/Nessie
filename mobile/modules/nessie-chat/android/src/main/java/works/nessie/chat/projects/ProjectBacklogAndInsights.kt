package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class BacklogData(
    val iterations: List<JSONObject>,
    val tasks: List<JSONObject>,
    val canWrite: Boolean,
)

@Composable
internal fun ProjectBacklogPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    var showCreateSprint by remember { mutableStateOf(false) }
    var sprintName by remember { mutableStateOf("") }
    var deleteTarget by remember { mutableStateOf<JSONObject?>(null) }
    var moveTarget by remember { mutableStateOf<JSONObject?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId, actions.version) {
        val entry = session.projObj("/api/v1/tasks/projects/$seg")
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        val iterations = runCatching { session.projRows("/api/v1/tasks/projects/$seg/iterations") }
            .getOrDefault(emptyList())
        val tasks = runCatching { session.projRows("/api/v1/tasks?project=$seg") }.getOrDefault(emptyList())
        val archived = project.text("archivedAt").isNotEmpty()
        val canWrite = !archived && (project.optBoolean("viewerCanWrite") || entry.text("access") == "full")
        BacklogData(iterations, tasks, canWrite)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("navigation.tileLabels.backlog"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = if (read.value?.canWrite == true) {
            {
                NessieFAB(NessieIconName.Plus, session.proj("backlog.addSprint"), onClick = {
                    sprintName = ""
                    showCreateSprint = true
                })
            }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Backlog)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("backlog.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                if (data.iterations.isEmpty()) {
                    NessieSection(title = session.proj("backlog.sprints")) {
                        NessieEmptyState(session.proj("backlog.noSprints"), icon = NessieIconName.Calendar)
                    }
                } else {
                    data.iterations.forEach { iter ->
                        val status = iter.text("status").ifEmpty { "planned" }
                        val sprintTasks = data.tasks.filter { it.text("iterationId") == iter.id }
                        NessiePageMargin {
                            NessieCard {
                                NessieCardHeader(
                                    title = iter.text("name"),
                                    status = session.proj("backlog.status.$status"),
                                    tone = projStatusTone(status),
                                )
                                if (sprintTasks.isEmpty()) {
                                    NessieText(
                                        session.proj("backlog.noTasksInSprint"),
                                        role = NessieTextRole.Label,
                                        color = NessieColorRole.InkMuted,
                                    )
                                } else {
                                    sprintTasks.forEach { task ->
                                        NessieListRow(
                                            session.projTicketTitle(task),
                                            subtitle = projDetails(task.text("key"), session.projWaitingFor(task)).ifEmpty { null },
                                            leading = projTicketMark(task),
                                            accessory = NessieRowAccessory.Pill(
                                                session.projStatusLabel(task.text("status")),
                                                projStatusTone(task.text("status")),
                                            ),
                                            onClick = { if (data.canWrite) moveTarget = task },
                                        )
                                    }
                                }
                                if (data.canWrite) {
                                    NessieButtonRow {
                                        if (status == "planned") {
                                            NessieButton(
                                                session.proj("backlog.start"),
                                                onClick = {
                                                    actions.submit("start-${iter.id}", session.proj("backlog.error")) {
                                                        session.exchange(
                                                            "/api/v1/tasks/iterations/${segment(iter.id)}",
                                                            "PATCH",
                                                            JSONObject().put("status", "active"),
                                                        )
                                                        toast = NessieToast(session.proj("boardSettings.saved"))
                                                        actions.refresh()
                                                    }
                                                },
                                                variant = NessieButtonVariant.Primary,
                                                size = NessieButtonSize.Compact,
                                            )
                                        } else if (status == "active") {
                                            NessieButton(
                                                session.proj("backlog.complete"),
                                                onClick = {
                                                    actions.submit("done-${iter.id}", session.proj("backlog.error")) {
                                                        session.exchange(
                                                            "/api/v1/tasks/iterations/${segment(iter.id)}",
                                                            "PATCH",
                                                            JSONObject().put("status", "completed"),
                                                        )
                                                        toast = NessieToast(session.proj("boardSettings.saved"))
                                                        actions.refresh()
                                                    }
                                                },
                                                variant = NessieButtonVariant.Primary,
                                                size = NessieButtonSize.Compact,
                                            )
                                        }
                                        NessieButton(
                                            session.proj("backlog.delete"),
                                            onClick = { deleteTarget = iter },
                                            variant = NessieButtonVariant.Plain,
                                            size = NessieButtonSize.Compact,
                                            destructive = true,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                val unscheduled = data.tasks.filter {
                    it.text("iterationId").isEmpty() && it.text("archivedAt").isEmpty()
                }
                NessieSection(title = session.proj("backlog.title", "count" to unscheduled.size)) {
                    if (unscheduled.isEmpty()) {
                        NessieEmptyState(session.proj("backlog.noTasksInSprint"), icon = NessieIconName.Checklist)
                    } else {
                        unscheduled.forEach { task ->
                            NessieListRow(
                                session.projTicketTitle(task),
                                subtitle = projDetails(task.text("key"), session.projWaitingFor(task)).ifEmpty { null },
                                leading = projTicketMark(task),
                                accessory = if (data.canWrite && data.iterations.isNotEmpty()) {
                                    NessieRowAccessory.Chevron
                                } else {
                                    null
                                },
                                onClick = if (data.canWrite && data.iterations.isNotEmpty()) {
                                    { moveTarget = task }
                                } else {
                                    null
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("backlog.addSprint"),
        isPresented = showCreateSprint,
        onClose = { showCreateSprint = false },
        confirm = NessieSheetAction(
            title = session.proj("shell.create.title"),
            enabled = sprintName.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-sprint",
        ) {
            val trimmed = sprintName.trim()
            actions.submit("create-sprint", session.proj("backlog.error")) {
                session.exchange(
                    "/api/v1/tasks/projects/$seg/iterations",
                    "POST",
                    JSONObject().put("name", trimmed),
                )
                showCreateSprint = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("backlog.sprintName"), isRequired = true) {
                NessieTextField(
                    sprintName,
                    { sprintName = it },
                    session.proj("backlog.newSprintPlaceholder"),
                )
            }
        }
    }

    deleteTarget?.let { target ->
        NessieConfirm(
            isPresented = true,
            title = session.proj("backlog.deleteSprintTitle", "name" to target.text("name")),
            message = session.proj("backlog.deleteSprintBody"),
            confirmTitle = session.proj("common.delete"),
            cancelTitle = session.proj("common.cancel"),
            onConfirm = {
                actions.submit("del-${target.id}", session.proj("backlog.error")) {
                    session.exchange("/api/v1/tasks/iterations/${segment(target.id)}", "DELETE")
                    toast = NessieToast(session.proj("boardSettings.saved"))
                    actions.refresh()
                }
            },
            onDismiss = { deleteTarget = null },
        )
    }

    moveTarget?.let { task ->
        val iterations = read.value?.iterations.orEmpty()
        NessieSheet(
            title = session.proj("backlog.moveToSprint"),
            isPresented = true,
            onClose = { moveTarget = null },
        ) {
            NessieSection {
                NessieListRow(
                    session.proj("backlog.backlog"),
                    accessory = if (task.text("iterationId").isEmpty()) NessieRowAccessory.Check else null,
                    onClick = {
                        moveTarget = null
                        actions.submit("move-${task.id}", session.proj("backlog.error")) {
                            session.exchange(
                                "/api/v1/tasks/${segment(task.id)}/iteration",
                                "POST",
                                JSONObject().put("iterationId", JSONObject.NULL),
                            )
                            actions.refresh()
                        }
                    },
                )
                iterations.forEach { iter ->
                    NessieListRow(
                        iter.text("name"),
                        accessory = if (task.text("iterationId") == iter.id) NessieRowAccessory.Check else null,
                        onClick = {
                            moveTarget = null
                            actions.submit("move-${task.id}", session.proj("backlog.error")) {
                                session.exchange(
                                    "/api/v1/tasks/${segment(task.id)}/iteration",
                                    "POST",
                                    JSONObject().put("iterationId", iter.id),
                                )
                                actions.refresh()
                            }
                        },
                    )
                }
            }
        }
    }
}

@Composable
internal fun ProjectInsightsPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    val read = readPage(projectId, actions.version) {
        session.projObj("/api/v1/tasks/projects/$seg/insights")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("navigation.tileLabels.insights"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Insights)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("insights.loadError"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                val velocity = data.rows("velocity")
                val summary = data.obj("summary")
                val totalPoints = summary.optInt("completedPoints")
                val avgVelocity = summary.optDouble("averageVelocity", 0.0)
                NessiePageMargin {
                    NessieStatGrid {
                        NessieStatTile(
                            session.proj("backlog.pointsDelivered"),
                            totalPoints.toString(),
                            tone = NessieTone.Success,
                        )
                        NessieStatTile(
                            session.proj("insights.velocity"),
                            String.format(session.copy.locale, "%.1f", avgVelocity),
                            tone = NessieTone.Info,
                        )
                    }
                }
                if (velocity.isNotEmpty()) {
                    NessiePageMargin {
                        NessieCard {
                            NessieCardHeader(session.proj("insights.velocity"))
                            NessieTrendChart(
                                label = session.proj("insights.velocity"),
                                series = listOf(
                                    NessieTrendSeries(session.proj("backlog.completed"), NessieTone.Success),
                                    NessieTrendSeries(session.proj("backlog.storyPoints"), NessieTone.Info),
                                ),
                                points = velocity.map { row ->
                                    NessieTrendPoint(
                                        label = row.text("name"),
                                        values = listOf(
                                            row.optDouble("completedPoints", 0.0),
                                            row.optDouble("committedPoints", 0.0),
                                        ),
                                    )
                                },
                            )
                        }
                    }
                    NessieSection(title = session.proj("backlog.sprints")) {
                        velocity.forEach { row ->
                            NessieListRow(
                                row.text("name"),
                                subtitle = session.proj(
                                    "backlog.iterationSummary",
                                    "done" to row.optInt("completedPoints"),
                                    "total" to row.optInt("committedPoints"),
                                    "tasks" to row.optInt("taskCount"),
                                ),
                            )
                        }
                    }
                } else {
                    NessieEmptyState(session.proj("insights.noCompletedSprints"), icon = NessieIconName.BarChart)
                }
            }
        }
    }
}

package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectOverviewData(
    val project: JSONObject,
    val boards: List<JSONObject>,
    val dashboards: List<JSONObject>,
    val tasks: List<JSONObject>,
    val readiness: JSONObject,
    /** The sections whose own read failed: each says so and offers the read again. */
    val failed: Set<OverviewPart>,
)

private enum class OverviewPart { Boards, Dashboards, Tasks, Readiness }

/**
 * `/projects/:projectId` — the project's overview. `?task=` opens that ticket's sheet over it, and closing
 * the sheet leaves the overview.
 */
@Composable
internal fun ProjectOverviewPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    val signals = rememberActions()
    val writer = remember(projectId) { ProjectWriter(session, projectId, signals) }
    val read = readPage(projectId, actions.version + signals.version) {
        val entry = session.projObj("/api/v1/tasks/projects/$seg")
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        // One section's failure is that section's to say, not the whole page's.
        val failed = mutableSetOf<OverviewPart>()
        suspend fun <T> section(part: OverviewPart, empty: T, load: suspend () -> T): T = try {
            load()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.i("NessieProjects", "A project section was not read", error)
            failed += part
            empty
        }
        val boards = section(OverviewPart.Boards, emptyList()) {
            session.projRows("/api/v1/tasks/projects/$seg/boards")
        }
        val dashes = section(OverviewPart.Dashboards, emptyList()) {
            session.projRows("/api/v1/integrations/dashboards?projectId=$seg")
        }
        val tasks = section(OverviewPart.Tasks, emptyList()) { session.projRows("/api/v1/tasks?project=$seg") }
        val readiness = section(OverviewPart.Readiness, JSONObject()) {
            session.projObj("/api/v1/tasks/projects/$seg/quality-readiness")
        }
        ProjectOverviewData(project, boards, dashes, tasks, readiness, failed)
    }

    val title = read.value?.project?.text("name").orEmpty()
        .ifEmpty { session.proj("shell.projectSections.overview") }
    val tables = rememberTablesEnabled(session)

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
        toast = writer.toast,
        onDismissToast = { writer.toast = null },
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
                fun count(value: Int, part: OverviewPart) = if (part in data.failed) "—" else value.toString()
                val unread: @Composable (String) -> Unit = { key ->
                    NessieErrorState(
                        session.proj(key), layout = NessieStateLayout.Inline, onRetry = actions::refresh,
                    )
                }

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
                        NessieStatTile(
                            session.proj("navigation.tileLabels.board"), count(data.boards.size, OverviewPart.Boards),
                        )
                        NessieStatTile(
                            session.proj("projectWork.openWork"),
                            count(openCount, OverviewPart.Tasks),
                            tone = NessieTone.Info,
                        )
                        NessieStatTile(
                            session.projStatusLabel("done"),
                            count(doneCount, OverviewPart.Tasks),
                            tone = NessieTone.Success,
                        )
                        NessieStatTile(
                            session.proj("navigation.tileLabels.dashboards"),
                            count(data.dashboards.size, OverviewPart.Dashboards),
                        )
                    }
                }
                if (OverviewPart.Tasks in data.failed) unread("projectWork.tasksError")
                if (OverviewPart.Readiness in data.failed) unread("projectOverview.readinessError")
                if (data.readiness.obj("kickoff").text("agentId").isNotEmpty()) {
                    NessiePageMargin { ProjectKickoffCard(session, projectId, data.readiness, actions) }
                }
                ProjectQualitySection(writer, data.readiness)
                ProjectNeedsActionSection(session, data.readiness.rows("needsAction"))
                ProjectSignalsSections(writer, data.readiness)
                if (OverviewPart.Tasks !in data.failed) ProjectWorkSection(session, projectId, data.tasks)
                NessieSection(title = session.proj("navigation.tileLabels.board")) {
                    if (OverviewPart.Boards in data.failed) {
                        unread("boardDirectory.error")
                    } else if (data.boards.isEmpty()) {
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
                if (project.text("archivedAt").isEmpty()) {
                    PlannedEvents(session, "project", projectId, actions.version, own = true) { form, _ ->
                        form.copy(project = projectId)
                    }
                }
                if (OverviewPart.Dashboards in data.failed) {
                    NessieSection(title = session.proj("navigation.tileLabels.dashboards")) {
                        unread("dashboardList.loadError")
                    }
                } else if (data.dashboards.isNotEmpty()) {
                    NessieSection(title = session.proj("navigation.tileLabels.dashboards")) {
                        data.dashboards.forEach { dash ->
                            NessieListRow(
                                dash.text("title"),
                                leading = NessieRowLeading.Icon(NessieIconName.Dashboard, NessieTone.Info),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open("${projPath(projectId, "dashboards")}/${segment(dash.id)}") },
                            )
                            key(dash.id) {
                                DashboardPreview(
                                    session, dash.id, live = false,
                                    failure = session.dashboards("projects.dashboardDetail.loadError"),
                                ) { session.open("${projPath(projectId, "dashboards")}/${segment(dash.id)}") }
                            }
                        }
                    }
                }
                DocsRecentSection(session, projectId)
                NessieSection(title = session.proj("projectSettings.sections")) {
                    NessieListRow(
                        session.proj("navigation.tileLabels.docs"),
                        leading = NessieRowLeading.Icon(NessieIconName.Document),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open(projPath(projectId, "docs")) },
                    )
                    if (tables) NessieListRow(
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
                    ProjectDoorwayRows(session, projectId, actions.version)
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
    ProjectOverviewTicket(session, projectId, read.value, actions::refresh)
}

/** The ticket the address asks for, over the overview, and a new ticket of its epic. */
@Composable
private fun ProjectOverviewTicket(
    session: PageSession, projectId: String, data: ProjectOverviewData?, refresh: () -> Unit,
) {
    val requested = session.uri.getQueryParameter("task").orEmpty()
    var activeTaskId by remember(projectId) { mutableStateOf<String?>(requested.ifEmpty { null }) }
    var creatingInEpic by remember(projectId) { mutableStateOf<String?>(null) }
    LaunchedEffect(requested) { if (requested.isNotEmpty()) activeTaskId = requested }

    /** The address follows the sheet, so a link to the same ticket opens it again. */
    fun show(id: String?) {
        if (id == activeTaskId) return
        activeTaskId = id
        session.open(projPath(projectId) + id?.let { "?task=${segment(it)}" }.orEmpty())
        if (id == null) refresh()
    }

    activeTaskId?.let { taskId ->
        // The server says who may change the ticket.
        ProjectTicketSheet(
            session = session, projectId = projectId, boardId = "", columns = emptyList(),
            taskId = taskId, canWrite = true,
            onClose = { show(null) },
            onOpenTicket = { id, project ->
                if (project.isEmpty() || project == projectId) {
                    show(id)
                } else {
                    show(null)
                    session.open("${projPath(project, "board")}?task=${segment(id)}")
                }
            },
            onOpenRoute = session::open,
            onCreateInEpic = { epic ->
                // A ticket made inside an epic opens its own sheet once the epic's has closed.
                show(null)
                creatingInEpic = epic
            },
            onDependenciesChanged = refresh,
            onSaved = { show(null) },
        )
    }
    creatingInEpic?.let { epic ->
        val board = data?.boardOf(epic)
        ProjectTicketSheet(
            session = session, projectId = projectId, boardId = board?.id.orEmpty(),
            columns = board?.rows("columns").orEmpty(), taskId = null, canWrite = true,
            onClose = { creatingInEpic = null },
            inEpic = epic,
            onSaved = {
                creatingInEpic = null
                refresh()
            },
        )
    }
}

/** The board a new ticket of this epic belongs on: the epic's own, else the project's default board. */
private fun ProjectOverviewData.boardOf(epic: String): JSONObject? {
    val task = tasks.firstOrNull { it.id == epic }
    val placed = task?.obj("boardPlacement")?.text("boardId").orEmpty().ifEmpty { task?.text("boardId").orEmpty() }
    return boards.firstOrNull { it.id == placed } ?: boards.firstOrNull { it.optBoolean("isDefault") }
        ?: boards.firstOrNull()
}

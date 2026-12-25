package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** `/projects/:projectId/dashboards` — the project's dashboards: search them or start one. */
@Composable
internal fun ProjectDashboardsPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }

    val read = readPage(projectId, actions.version) {
        val response = session.page("$DASHBOARDS_ROOT?projectId=${segment(projectId)}")
        response.rows("data").map(DashboardSummary::of)
    }

    // A live project the reader may change.
    val canCreate = readPage("$projectId:project", actions.version) {
        val project = session.page("/api/v1/tasks/projects").rows("data").firstOrNull { it.id == projectId }
        project != null && (project.isNull("archivedAt") || project.text("archivedAt").isEmpty()) &&
            project.optBoolean("viewerCanWrite", true)
    }.value == true

    /** A new dashboard, opened as it is or with Dashboard Designer beside it. */
    fun create(designer: Boolean) {
        actions.submit("create-dashboard", session.dashboards("projects.dashboardList.createFailed")) {
            val body = JSONObject().put("projectId", projectId)
                .put("title", session.dashboards("projects.dashboardList.untitled"))
            val id = session.post(DASHBOARDS_ROOT, body).dashboardString("id")
                ?: throw DashboardFailure("The new dashboard has no id")
            actions.refresh()
            session.open("${projPath(projectId, "dashboards")}/${segment(id)}" + if (designer) "/designer" else "")
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("navigation.tileLabels.dashboards"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = actions.error?.let { NessieToast(it) },
        onDismissToast = { actions.clearError() },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Dashboards)
        val all = read.value
        when {
            all != null -> {
                val busy = actions.busy == "create-dashboard"
                DashboardList(
                    session, projectId, all, query, { query = it },
                    startChat = if (canCreate) ({ create(true) }) else null, busy = busy,
                )
                if (canCreate) {
                    NessiePageMargin {
                        NessieButtonRow {
                            NessieButton(
                                session.dashboards("projects.dashboardList.askDesigner"),
                                onClick = { create(true) }, variant = NessieButtonVariant.Primary, isLoading = busy,
                            )
                            NessieButton(
                                session.dashboards("projects.dashboardList.blank"),
                                onClick = { create(false) }, isLoading = busy,
                            )
                        }
                    }
                }
            }
            read.failed -> NessieErrorState(
                session.dashboards("projects.dashboardList.loadError"),
                onRetry = actions::refresh,
            )
            else -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
    }
}

@Composable
private fun DashboardList(
    session: PageSession, projectId: String, all: List<DashboardSummary>, query: String,
    onQuery: (String) -> Unit,
    startChat: (() -> Unit)?, busy: Boolean,
) {
    if (all.isEmpty()) {
        NessieEmptyState(
            session.dashboards("projects.dashboardList.emptyTitle"),
            message = session.dashboards("projects.dashboardList.emptyBody"),
            icon = NessieIconName.Dashboard,
        ) {
            if (startChat != null) {
                NessieButton(
                    session.dashboards("projects.dashboardList.startChat"), onClick = startChat, isLoading = busy,
                )
            }
        }
        return
    }
    NessiePageMargin {
        NessieSearchField(query, onQuery, placeholder = session.dashboards("projects.dashboardList.search"))
    }
    val term = query.trim()
    val items = if (term.isEmpty()) all else all.filter { it.title.contains(term, ignoreCase = true) }
    if (items.isEmpty()) {
        NessieEmptyState(session.dashboards("projects.dashboardList.noSearchMatch"), icon = NessieIconName.Dashboard)
        return
    }
    NessieSection {
        items.forEach { dashboard ->
            val built = if (dashboard.byAgent) session.dashboards("projects.dashboardList.builtByAgent") else null
            NessieListRow(
                dashboard.title,
                subtitle = listOfNotNull(session.dashboardAgo(dashboard.updatedAt), built).joinToString(" · "),
                leading = NessieRowLeading.Icon(NessieIconName.Dashboard, NessieTone.Info),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("${projPath(projectId, "dashboards")}/${segment(dashboard.id)}") },
            )
        }
    }
}

/** `/projects/:projectId/dashboards/:dashboardId` and its designer addresses — the shared dashboard
 * page inside its project. `rest` is what follows the dashboard's id. */
@Composable
internal fun ProjectDashboardDetailPage(
    session: PageSession, projectId: String, dashboardId: String, rest: List<String> = emptyList(),
) {
    val designer = if (rest.firstOrNull() != "designer") null else {
        DashboardDesignerLink(if (rest.getOrNull(1) == "replies") rest.getOrNull(2) else null)
    }
    key(projectId, dashboardId) { DashboardPage(session, dashboardId, designer) }
}

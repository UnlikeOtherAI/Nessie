package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ProjectDashboardsPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    var showCreate by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId, actions.version) {
        session.projRows("/api/v1/integrations/dashboards?projectId=$seg")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("navigation.tileLabels.dashboards"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = {
            NessieFAB(NessieIconName.Plus, session.proj("dashboards.title"), onClick = {
                newTitle = ""
                showCreate = true
            })
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Dashboards)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("dashboards.dashboardUnavailable"),
                onRetry = actions::refresh,
            )
            else -> {
                val dashboards = read.value.orEmpty()
                NessieSection(title = session.proj("navigation.tileLabels.dashboards")) {
                    if (dashboards.isEmpty()) {
                        NessieEmptyState(session.proj("common.pagination.empty"), icon = NessieIconName.Dashboard)
                    } else {
                        dashboards.forEach { dash ->
                            NessieListRow(
                                dash.text("title"),
                                subtitle = dash.text("description").ifEmpty { null },
                                leading = NessieRowLeading.Icon(NessieIconName.Dashboard, NessieTone.Info),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    session.open("${projPath(projectId, "dashboards")}/${segment(dash.id)}")
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("dashboards.dashboard"),
        isPresented = showCreate,
        onClose = { showCreate = false },
        confirm = NessieSheetAction(
            title = session.proj("shell.create.title"),
            enabled = newTitle.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-dash",
        ) {
            val trimmed = newTitle.trim()
            actions.submit("create-dash", session.proj("common.forms.actionFailed")) {
                val created = session.post(
                    "/api/v1/integrations/dashboards",
                    JSONObject().put("projectId", projectId).put("title", trimmed),
                )
                showCreate = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
                if (created.id.isNotEmpty()) {
                    session.open("${projPath(projectId, "dashboards")}/${segment(created.id)}")
                }
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("dashboards.title"), isRequired = true) {
                NessieTextField(newTitle, { newTitle = it }, session.proj("dashboards.title"))
            }
        }
    }
}

private data class DashboardDetailData(
    val dashboard: JSONObject,
    val widgets: List<Pair<JSONObject, JSONObject?>>,
)

@Composable
internal fun ProjectDashboardDetailPage(session: PageSession, projectId: String, dashboardId: String) {
    val actions = rememberActions()
    val seg = segment(dashboardId)
    var confirmDelete by remember { mutableStateOf(false) }

    val read = readPage(dashboardId, actions.version) {
        val dash = session.projObj("/api/v1/integrations/dashboards/$seg")
        val widgets = dash.rows("widgets").map { widget ->
            val data = runCatching {
                session.projObj("/api/v1/integrations/dashboard-widgets/${segment(widget.id)}/data")
            }.getOrNull()
            widget to data
        }
        DashboardDetailData(dash, widgets)
    }

    val title = read.value?.dashboard?.text("title")?.ifEmpty { null }
        ?: session.proj("dashboards.title")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                title,
                leading = NessieBarLeading.Back { session.emit("back") },
                actions = listOf(
                    NessieBarAction(NessieIconName.Refresh, session.proj("knowledge.refresh")) { actions.refresh() },
                    NessieBarAction(NessieIconName.Trash, session.proj("common.delete")) { confirmDelete = true },
                ),
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Dashboards)
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("dashboards.dashboardUnavailable"),
                onRetry = actions::refresh,
            )
            else -> {
                if (!read.accessLost) InboxLive(session, "dashboard:$dashboardId", 60_000L, read.loading) { actions.refresh() }
                val data = read.value ?: return@NessieScreen
                val desc = data.dashboard.text("description")
                if (desc.isNotEmpty()) {
                    NessiePageHeader(title, subtitle = desc)
                }
                if (data.widgets.isEmpty()) {
                    NessieEmptyState(session.proj("common.pagination.empty"), icon = NessieIconName.Dashboard)
                } else {
                    data.widgets.forEach { (widget, payload) ->
                        NessiePageMargin {
                            NessieCard {
                                NessieCardHeader(
                                    title = widget.text("title"),
                                    eyebrow = widget.text("kind").ifEmpty { null },
                                )
                                val value = payload?.text("value").orEmpty()
                                val rows = payload?.obj("dataset")?.rows("rows")
                                    ?.ifEmpty { payload.rows("rows") }
                                    .orEmpty()
                                when {
                                    value.isNotEmpty() -> NessieText(value, role = NessieTextRole.Title)
                                    rows.isNotEmpty() -> rows.take(10).forEach { row ->
                                        val label = row.text("label").ifEmpty { row.text("name") }
                                        val metric = row.opt("value")?.toString().orEmpty()
                                        NessieValueRow(label, metric)
                                    }
                                    else -> NessieText(
                                        session.proj("common.pagination.empty"),
                                        role = NessieTextRole.Label,
                                        color = NessieColorRole.InkMuted,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    NessieConfirm(
        isPresented = confirmDelete,
        title = session.proj("common.delete"),
        confirmTitle = session.proj("common.delete"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            actions.submit("del-dash", session.proj("common.forms.actionFailed")) {
                session.exchange("/api/v1/integrations/dashboards/$seg", "DELETE")
                session.open(projPath(projectId, "dashboards"))
            }
        },
        onDismiss = { confirmDelete = false },
    )
}

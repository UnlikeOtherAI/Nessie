package works.nessie.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** How often an open dashboard is read again. The app's activity socket subscribes the team, not one
 * dashboard, so a change made elsewhere may only arrive with the next read. */
internal const val DASHBOARD_REREAD_MS = 30_000L

private const val DASHBOARD_MARK_MS = 2_400L

/** Where a designer address wants the conversation: its root, or one reply thread. */
internal class DashboardDesignerLink(val replyId: String?)

/** One dashboard: its insights and its widgets on the web's grid, kept current, and changed in edit mode. */
@Composable
internal fun DashboardPage(session: PageSession, dashboardId: String, designer: DashboardDesignerLink? = null) {
    val model = remember(session, dashboardId) { DashboardPageModel(session, dashboardId) }
    val scope = rememberCoroutineScope()
    val state = remember(model) { DashboardPageState(session, model, scope) }
    // A designer address opens the conversation once; coming back shows the dashboard.
    var openedDesigner by rememberSaveable(dashboardId) { mutableStateOf(false) }
    LaunchedEffect(model, LocalGrantRevision.current) {
        model.load()
        model.readProject()
        if (designer != null && !openedDesigner && !model.archived && model.detail != null) {
            openedDesigner = true
            state.openDesigner(designer.replyId)
        }
    }
    InboxLive(session, "dashboard:$dashboardId", DASHBOARD_REREAD_MS, model.loading, dashboardId) {
        scope.launch { model.load() }
    }
    val detail = model.detail
    LaunchedEffect(detail?.revision) { detail?.let(state.arrangement::adopt) }
    DisposableEffect(state) { onDispose { state.arrangement.seal() } }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                detail?.title ?: session.dashboards("projects.dashboardDetail.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
                overflow = state.menu(),
            )
        },
        onRefresh = { model.pull() },
        toast = model.toast,
        onDismissToast = { model.toast = null },
    ) {
        when {
            detail != null -> DashboardContent(state, detail)
            model.failed -> NessieErrorState(
                session.dashboards("projects.dashboardDetail.loadError"),
                onRetry = {
                    session.readAfresh()
                    scope.launch { model.load() }
                },
            )
            else -> NessieSkeleton(variant = NessieSkeletonVariant.Cards)
        }
    }
    DashboardPageSheets(state)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun DashboardContent(state: DashboardPageState, detail: DashboardDetail) {
    val session = state.session
    val model = state.model
    val scope = rememberCoroutineScope()
    val places = remember { mutableMapOf<String, BringIntoViewRequester>() }
    LaunchedEffect(model.changed) {
        if (model.changed.isEmpty()) return@LaunchedEffect
        if (state.follow && !state.arrangement.editing) {
            detail.orderedWidgets.firstOrNull { it.id in model.changed }?.let { places[it.id]?.bringIntoView() }
        }
        // What changed stays marked for a moment.
        delay(DASHBOARD_MARK_MS)
        model.changed = emptySet()
    }
    if (detail.description.isNotEmpty()) {
        NessiePageMargin {
            NessieText(detail.description, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
        }
    }
    if (detail.filters.isNotEmpty()) {
        NessiePageMargin {
            DashboardNote(session.dashboards("filtered", "filters" to detail.filters.joinToString(", ")))
        }
    }
    if (detail.insights.isNotEmpty()) {
        NessieSection(title = session.dashboards("insights")) {
            detail.insights.forEach { insight ->
                NessieListRow(
                    insight.text,
                    leading = NessieRowLeading.Icon(NessieIconName.Info, dashboardTone(insight.tone)),
                    titleLines = 8,
                )
            }
        }
    }
    if (detail.widgets.isEmpty()) {
        NessieEmptyState(
            session.dashboards("projects.dashboardDetail.noWidgets"),
            message = session.dashboards("projects.dashboardDetail.emptyBody"),
            icon = NessieIconName.Dashboard,
        ) {
            if (!model.archived) {
                NessieButton(
                    session.dashboards("designer.title"), onClick = { state.openDesigner() },
                    variant = NessieButtonVariant.Primary,
                )
                if (state.canEdit) {
                    NessieButton(
                        session.dashboards("projects.dashboardDetail.addWidgetYourself"),
                        onClick = {
                            state.beginEditing()
                            state.present(null)
                        },
                    )
                }
            }
        }
        DashboardNotes(state, detail)
        return
    }
    DashboardWidgetGrid(state, detail, places)
    DashboardNotes(state, detail)
}

/** Opened from a conversation, a dashboard also names where its figures come from. */
@Composable
private fun DashboardNotes(state: DashboardPageState, detail: DashboardDetail) {
    if (state.session.uri.pathSegments.firstOrNull() != "channels") return
    DashboardSourceNotes(state.session, state.model.path, detail.revision, detail.attributions)
}

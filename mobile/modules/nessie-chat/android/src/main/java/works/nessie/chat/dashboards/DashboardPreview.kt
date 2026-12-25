package works.nessie.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import kotlinx.coroutines.launch
import works.nessie.ui.*

// A dashboard shown small where it is talked about: its first widgets, drawn by the page's own
// card, as one doorway to the whole.

/** Inside a preview a list under a chart is left out and any other list is cut short. */
internal val LocalDashboardPreview = compositionLocalOf { false }

@Composable
internal fun DashboardPreview(
    session: PageSession, dashboardId: String,
    /** Whether it follows changes as they happen, as the web does in a conversation. */
    live: Boolean,
    failure: String,
    open: () -> Unit,
) {
    val model = remember(session, dashboardId) { DashboardPageModel(session, dashboardId, widgetLimit = 2) }
    val scope = rememberCoroutineScope()
    // Read only while some of it is on screen.
    var seen by remember { mutableStateOf(false) }
    val reload: () -> Unit = { scope.launch { model.load() } }
    Column(Modifier.fillMaxWidth().onGloballyPositioned { seen = !it.boundsInWindow().isEmpty }) {
        if (seen) {
            LaunchedEffect(model, LocalGrantRevision.current) { model.load() }
            if (live) {
                InboxLive(
                    session, "dashboard:$dashboardId", DASHBOARD_REREAD_MS, model.loading, dashboardId,
                    refresh = reload,
                )
            } else {
                RefreshVisiblePage(session, model.loading, refresh = reload)
            }
        }
        val detail = model.detail
        when {
            detail != null -> DashboardPictured(session, model, detail, open)
            model.failed -> NessiePageMargin { DashboardNote(failure) }
            else -> NessieSpinner(label = session.dashboards("loading"))
        }
    }
}

@Composable
private fun DashboardPictured(
    session: PageSession, model: DashboardPageModel, detail: DashboardDetail, open: () -> Unit,
) {
    val widgets = detail.orderedWidgets.take(2)
    if (widgets.isEmpty()) return
    val label = session.dashboards("openWorkspace", "title" to detail.title)
    NessiePageMargin {
        Box(Modifier.fillMaxWidth().heightIn(max = NessieSpace.s40 * 9).clipToBounds()) {
            Column(
                Modifier.wrapContentHeight(unbounded = true, align = androidx.compose.ui.Alignment.Top)
                    .clearAndSetSemantics {},
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                CompositionLocalProvider(LocalDashboardPreview provides true) {
                    for (widget in widgets) {
                        DashboardWidgetCard(
                            session, widget, model.projections[widget.id], widget.id in model.failedWidgets,
                            onRetry = null, embedded = true,
                        )
                    }
                }
            }
            // The whole picture is one doorway; nothing inside it can be pressed.
            Box(Modifier.matchParentSize().clickable(onClickLabel = label, onClick = open)
                .clearAndSetSemantics { contentDescription = label })
        }
    }
}

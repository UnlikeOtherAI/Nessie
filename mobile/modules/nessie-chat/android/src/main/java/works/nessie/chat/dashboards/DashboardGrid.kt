package works.nessie.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import works.nessie.ui.*

// The widgets on the web's grid: one column on a phone, the eight and twelve column arrangements wider.

private class DashboardBreakpoint(val name: String, val minWidth: Int, val columns: Int)

/** The breakpoints of the web's grid, narrowest first; the order a change answers by. */
private val DASHBOARD_GRIDS = listOf(
    DashboardBreakpoint("sm", 0, 4), DashboardBreakpoint("md", 600, 8), DashboardBreakpoint("lg", 900, 12),
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun DashboardWidgetGrid(
    state: DashboardPageState, detail: DashboardDetail, places: MutableMap<String, BringIntoViewRequester>,
) {
    val session = state.session
    val model = state.model
    val arrangement = state.arrangement
    val scope = rememberCoroutineScope()
    val layout = arrangement.edited ?: detail.completeLayout
    if (arrangement.editing) {
        NessiePageMargin {
            if (arrangement.conflict) DashboardNote(session.dashboards("common.autosave.conflict"))
            else NessieSaveStatus(arrangement.state, onRetry = arrangement::retry)
        }
    }
    fun items(rects: List<DashboardRect>, columns: Int) = rects.mapNotNull { rect ->
        val widget = detail.widgets.firstOrNull { it.id == rect.widgetId } ?: return@mapNotNull null
        val limit = dashboardSizeLimit(widget.kind)
        NessieArrangeItem(
            widget.id, widget.title.ifEmpty { session.dashboards("widget") },
            column = rect.x, row = rect.y, width = rect.w, height = rect.h,
            minWidth = minOf(limit.minWidth, columns), maxWidth = minOf(limit.maxWidth, columns),
            minHeight = limit.minHeight, maxHeight = limit.maxHeight,
        )
    }
    NessiePageMargin {
        NessieArrangeGrid(
            layouts = DASHBOARD_GRIDS.map {
                NessieArrangeLayout(
                    it.minWidth.dp, it.columns, items(layout[it.name].orEmpty(), it.columns),
                    oneColumn = it.name == "sm",
                )
            },
            isEditing = arrangement.editing,
            labels = dashboardArrangeLabels(session),
            onChange = { index, items ->
                val rects = items.map { DashboardRect(it.id, it.column, it.row, it.width, it.height) }
                arrangement.commit(layout + (DASHBOARD_GRIDS[index].name to rects))
            },
            actions = { id ->
                val widget = detail.widgets.firstOrNull { it.id == id }
                if (widget == null) emptyList() else listOf(
                    NessieMenuItem(
                        session.dashboards("projects.dashboardDetail.edit"), NessieIconName.Pencil,
                    ) { state.present(widget) },
                    NessieMenuItem(
                        session.dashboards("projects.checklist.remove"), NessieIconName.Trash, destructive = true,
                    ) { state.askRemove(widget) },
                )
            },
        ) { id ->
            val widget = detail.widgets.firstOrNull { it.id == id } ?: return@NessieArrangeGrid
            Box(Modifier.bringIntoViewRequester(places.getOrPut(id) { BringIntoViewRequester() })) {
                DashboardWidgetCard(
                    session, widget, model.projections[id], id in model.failedWidgets,
                    onRetry = if (model.archived) null else {
                        { scope.launch { model.refresh(id) } }
                    },
                    lit = state.follow && !arrangement.editing && id in model.changed,
                    inGrid = true,
                )
            }
        }
    }
}

private fun dashboardArrangeLabels(session: PageSession) = NessieArrangeLabels(
    move = session.dashboards("arrange.move"), resize = session.dashboards("arrange.resize"),
    moveUp = session.dashboards("projects.ticketGrouping.moveUp"),
    moveDown = session.dashboards("projects.ticketGrouping.moveDown"),
    moveLeft = session.dashboards("arrange.moveLeft"), moveRight = session.dashboards("arrange.moveRight"),
    wider = session.dashboards("arrange.wider"), narrower = session.dashboards("arrange.narrower"),
    taller = session.dashboards("arrange.taller"), shorter = session.dashboards("arrange.shorter"),
)

package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.launch
import works.nessie.ui.*

// The rows as a grid: the way a tablet shows a table, and a phone when it is asked to. The bars over the
// rows are the same as over the list of records. The same page lives in ios/Tables/TablePageGrid.swift.

/** The page with the grid in it. The page itself stands still: the grid scrolls under its own names. */
@Composable
internal fun TableGridPage(
    session: PageSession, model: TablePageModel, state: TableGridState, lit: Map<String, Set<String>>,
    selection: TableRowSelection?, select: (TableRowSelection?) -> Unit,
    /** How high the page is, with the keyboard down. */
    height: Dp,
    openRow: (String) -> Unit, failed: (String) -> Unit,
    /** Everything over the rows, whichever way they are shown. */
    bars: @Composable () -> Unit,
    selectionBar: @Composable () -> Unit,
    /** The groups of a summary, or why there are no rows. */
    rows: @Composable () -> Unit,
) {
    val grid = state.rows
    val keyboard = WindowInsets.ime
    val density = LocalDensity.current
    val isLow by remember(keyboard, density, height) {
        derivedStateOf {
            height - with(density) { keyboard.getBottom(density).toDp() } < NessieSize.readableWidth
        }
    }
    // Typing leaves half of the screen; the bars make room for the rows then.
    val isCramped = grid.editing?.isTyping == true && isLow
    val hasRows = model.parts.summary == null && (model.rows.isNotEmpty() || grid.rows.isNotEmpty())
    Column(
        Modifier.fillMaxSize().padding(top = NessieSpace.s16),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
    ) {
        if (!isCramped) bars()
        if (hasRows && model.shownColumns.isNotEmpty()) {
            model.rowsFailure?.let { sentence ->
                NessieErrorState(
                    sentence, title = session.tables("states.couldNotLoad.title"), layout = NessieStateLayout.Inline,
                    onRetry = model::refresh,
                )
            }
            TableGrid(session, model, state, lit, selection, select, failed, Modifier.weight(1f))
            if (!isCramped) TableUnderGrid(session, model, selection, selectionBar)
            if (grid.editing != null || (grid.selection != null && selection == null)) {
                Column(
                    Modifier.padding(bottom = NessieSpace.s8),
                    verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                ) {
                    NessieDivider()
                    NessiePageMargin { TableGridBar(session, grid, openRow) }
                }
            }
        } else {
            Column(
                Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
            ) { rows() }
        }
    }
}

/** How many rows there are, or what to do with the ones picked. */
@Composable
private fun TableUnderGrid(
    session: PageSession, model: TablePageModel, selection: TableRowSelection?, selectionBar: @Composable () -> Unit,
) {
    val scope = rememberCoroutineScope()
    if (model.paging is NessiePagingState.Failed) {
        NessieLoadMore(model.paging, onClick = { scope.launch { model.more() } })
    }
    Column(Modifier.padding(bottom = NessieSpace.s8)) {
        if (selection != null) selectionBar() else NessiePageMargin {
            NessieText(
                tableCountLine(session, model), role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
            )
        }
    }
}

/** What a column's name offers, what can stand under it, and the question before it is removed. */
@Composable
internal fun TableGridMenus(
    session: PageSession, model: TablePageModel, state: TableGridState, sheets: TableSheetsState,
    failed: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val actions = TableColumnActions(session, model, state, sheets) { change ->
        scope.launch { if (change()) model.refresh() else sheets.fields.refusal?.let(failed) }
    }
    val heading = state.heading
    NessieActions(
        heading?.let { session.tables("header.menu", "name" to it.name) }.orEmpty(), isPresented = heading != null,
        onClose = { state.heading = null }, items = heading?.let(actions::items).orEmpty(),
    )
    val footing = state.footing
    val layout = state.layout
    NessieActions(
        footing?.let { session.tables("footer.menu", "name" to it.name) }.orEmpty(), isPresented = footing != null,
        onClose = { state.footing = null },
        items = footing?.let { column ->
            layout.choices(column.style.type).map { summary ->
                NessieMenuItem(layout.choiceName(column.style.type, summary), id = summary) {
                    scope.launch { layout.choose(column.key, summary)?.let(failed) }
                }
            }
        }.orEmpty(),
    )
    state.removing?.let { column ->
        NessieConfirm(
            isPresented = true,
            title = session.tables("remove.title"),
            confirmTitle = session.tables("remove.confirm"),
            cancelTitle = session.tables("remove.keep"),
            onConfirm = { actions.remove(column) },
            onDismiss = { state.removing = null },
            message = session.tables("remove.body", "name" to column.name),
        )
    }
}

/** The menu of a column. `changing` makes a change of the columns and shows what came of it. */
private class TableColumnActions(
    private val session: PageSession, private val model: TablePageModel, private val state: TableGridState,
    private val sheets: TableSheetsState, private val changing: (suspend () -> Boolean) -> Unit,
) {
    fun items(column: TableColumn): List<NessieMenuItem> {
        val canEdit = state.rows.canEdit
        val shown = model.shownColumns
        val place = shown.indexOfFirst { it.id == column.id }
        val before = shown.getOrNull(place - 1).takeIf { canEdit }
        val after = shown.getOrNull(place + 1).takeIf { canEdit && place >= 0 }
        return listOfNotNull(
            NessieMenuItem(session.tables("header.sortAsc")) { sort(column, "asc") },
            NessieMenuItem(session.tables("header.sortDesc")) { sort(column, "desc") },
            NessieMenuItem(session.tables("header.filter")) {
                model.parts = model.parts.copy(filter = tableFilterWithColumn(model.parts.filter, column.key))
                sheets.show(TableSheet.FILTER, model)
            },
            NessieMenuItem(session.tables("header.edit")) { edit(TableFieldsMode.Edit(column)) }.takeIf { canEdit },
            NessieMenuItem(session.tables("header.hide"), enabled = shown.size > 1) {
                model.parts = model.parts.copy(hidden = model.parts.hidden - column.key + column.key)
            },
            before?.let { NessieMenuItem(session.sheets("columns.moveBefore")) { move(column, it) } },
            after?.let { NessieMenuItem(session.sheets("columns.moveAfter")) { move(column, it) } },
            NessieMenuItem(session.tables("header.insertLeft")) { insert(column, after = false) }.takeIf { canEdit },
            NessieMenuItem(session.tables("header.insertRight")) { insert(column, after = true) }.takeIf { canEdit },
            NessieMenuItem(session.tables("header.remove"), destructive = true) { state.removing = column }
                .takeIf { canEdit },
        )
    }

    private fun sort(column: TableColumn, direction: String) {
        model.parts = model.parts.copy(order = listOf(TableOrder(column.key, direction)))
    }

    private fun insert(column: TableColumn, after: Boolean) {
        val known = model.detail?.liveColumns.orEmpty().map { it.id }
        edit(TableFieldsMode.Add, TableColumnBeside(column.id, after, known))
    }

    private fun edit(mode: TableFieldsMode, beside: TableColumnBeside? = null) {
        sheets.fields.show(mode, beside, isDirect = true)
        sheets.show(TableSheet.FIELDS, model)
    }

    private fun move(column: TableColumn, target: TableColumn) {
        val detail = model.detail ?: return
        changing { sheets.fields.moveOnto(detail, column, target) }
    }

    fun remove(column: TableColumn) = changing {
        val isGone = sheets.fields.remove(column)
        if (isGone) model.parts = model.parts.copy(hidden = model.parts.hidden - column.key)
        isGone
    }
}

package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** What the grid of one table's page holds: its rows, its layout, and what was pressed in it. */
internal class TableGridState(val rows: TableGridModel, val layout: TableLayoutModel) {
    /** Show as a table: a phone, or a narrow column of a tablet, shows the grid only when asked to. */
    var showAsTable by mutableStateOf(false)
    /** A column's name, or what stands under it. */
    var heading by mutableStateOf<TableColumn?>(null)
    var footing by mutableStateOf<TableColumn?>(null)
    var removing by mutableStateOf<TableColumn?>(null)
}

/** A table as a grid: named columns with the first one fixed, a line of totals, cells changed in place
 * (`TableGrid.tsx` on the web). The same screen lives in ios/Tables/TableGrid.swift. */
@Composable
internal fun TableGrid(
    session: PageSession, model: TablePageModel, state: TableGridState,
    /** The cells someone else just changed. */
    lit: Map<String, Set<String>>,
    /** The rows picked; null while nothing is being picked. */
    selection: TableRowSelection?,
    select: (TableRowSelection?) -> Unit,
    failed: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val links = LocalUriHandler.current
    val grid = state.rows
    val layout = state.layout
    val columns = model.shownColumns
    val rows = grid.rows
    val name = session.tables("grid.label", "name" to model.detail?.table?.name.orEmpty())
    val widths = columns.map { layout.width(it) }
    TableTotalsReading(model, layout)
    // The grid closes, or the page does: leaving a cell saves it here too.
    DisposableEffect(grid) {
        onDispose { if (!grid.commit(moving = false)) grid.cancel() }
    }

    fun tick(row: Int?) {
        if (!grid.commit(moving = false)) return
        if (row == null) {
            select(if (selection == null) TableRowSelection.All else null)
            return
        }
        val id = rows.getOrNull(row - 1)?.id ?: return
        val next = (selection ?: TableRowSelection.Ids(emptySet())).toggled(id, rows.map { it.id })
        select(next.takeIf { it != TableRowSelection.Ids(emptySet()) })
    }

    NessieSheetGrid(
        rows = remember(rows.size) { NessieSheetAxis(rows.size, NessieSize.touchTarget.value.toDouble()) },
        columns = remember(widths) {
            NessieSheetAxis(
                widths.size, NessieSize.touchTarget.value * 3.0,
                widths.mapIndexed { index, width -> NessieSheetRun(index + 1, index + 1, width) }, frozen = 1,
            )
        },
        labels = remember(session) { docsSheetLabels(session) },
        selection = grid.selection,
        onSelect = grid::select,
        value = { cell ->
            grid.at(cell)?.let { (row, column) ->
                session.tableGridCell(
                    column, row.values[column.key] ?: TableCell.Empty,
                    isMarked = column.key in lit[row.id].orEmpty(),
                    isPending = grid.overlay.isWaiting(row.id, column.key),
                )
            }
        },
        modifier = modifier.semantics { contentDescription = name },
        // Someone who may only read has nothing to edit: a second tap on a link opens it.
        onEdit = { cell ->
            if (grid.canEdit) grid.edit(cell) else grid.linkAt(cell)?.let { runCatching { links.openUri(it) } }
        },
        onResize = { range, width ->
            columns.getOrNull(range.first - 1)?.let { column ->
                scope.launch { layout.resize(column.key, width)?.let(failed) }
            }
        },
        onShow = grid::show,
        records = tableGridRecords(
            session, model, state, columns,
            isTicked = { row -> rows.getOrNull(row - 1)?.let { selection?.contains(it.id) } == true },
            ticks = tableGridTicks(selection, model.total ?: rows.size),
            onTick = if (grid.canEdit) ({ tick(it) }) else null,
        ),
        editor = grid.editing?.let { open ->
            grid.editedCell?.let { NessieSheetEditor(it, open.error) { TableGridField(session, grid, open.column) } }
        },
    )
}

private fun tableGridTicks(selection: TableRowSelection?, total: Int): NessieSheetRecords.Ticks {
    val count = selection?.count(total) ?: 0
    return when {
        count == 0 -> NessieSheetRecords.Ticks.None
        count >= total -> NessieSheetRecords.Ticks.All
        else -> NessieSheetRecords.Ticks.Some
    }
}

/** The names over the columns, the boxes beside the rows and the totals under them. */
private fun tableGridRecords(
    session: PageSession, model: TablePageModel, state: TableGridState, columns: List<TableColumn>,
    isTicked: (Int) -> Boolean, ticks: NessieSheetRecords.Ticks, onTick: ((Int?) -> Unit)?,
): NessieSheetRecords {
    val layout = state.layout
    val totals = layout.totals.associateBy { it.field.key }
    fun pressed(column: Int, open: (TableColumn) -> Unit) {
        val shown = columns.getOrNull(column - 1) ?: return
        if (state.rows.commit(moving = false)) open(shown)
    }
    return NessieSheetRecords(
        headings = columns.map { column ->
            val mark = when (model.parts.order.firstOrNull { it.field == column.key }?.direction) {
                null -> null
                "desc" -> NessieIconName.ArrowDown
                else -> NessieIconName.ArrowUp
            }
            NessieSheetRecords.Heading(column.name, column.style.type.icon, mark)
        },
        labels = NessieSheetRecords.Labels(
            tick = session.sheets("grid.row"), tickAll = session.tables("selection.all"),
            footing = session.tables("footer.addTotal"),
        ),
        onHeading = { pressed(it) { column -> state.heading = column } },
        footings = columns.map { column ->
            totals[column.key]?.let {
                NessieSheetRecords.Footing(layout.choiceName(column.style.type, it.summary), layout.text(it))
            } ?: NessieSheetRecords.Footing()
        },
        widths = TableGridShape.widths, ticks = ticks, isTicked = isTicked, onTick = onTick,
        onFooting = { pressed(it) { column -> state.footing = column } },
    )
}

/** The field over the cell being edited. The keyboard's action key saves it and goes one cell down; a
 * choice is saved the moment it is made. */
@Composable
private fun TableGridField(session: PageSession, grid: TableGridModel, column: TableColumn) {
    val open = grid.editing ?: return
    val keyboard = remember { FocusRequester() }
    LaunchedEffect(keyboard) { if (open.isTyping) keyboard.requestFocus() }
    Box(
        Modifier.fillMaxWidth().background(NessieTheme.palette.surface, RoundedCornerShape(NessieRadius.md))
            .padding(if (column.style.type.isTime) NessieSpace.s8 else NessieSpace.s0),
    ) {
        TableCellField(
            session, column, open.text,
            set = {
                grid.type(it)
                if (column.style.type == TableColumnType.CHOICE) grid.commit(moving = false)
            },
            hasError = open.error != null, modifier = Modifier.focusRequester(keyboard), startsAtEnd = true,
            onSubmit = { grid.commit(moving = true) },
        )
    }
}

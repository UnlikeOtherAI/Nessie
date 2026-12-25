package works.nessie.ui

import android.content.Context
import android.view.accessibility.AccessibilityManager
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.horizontalScrollAxisRange
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.scrollBy
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.verticalScrollAxisRange
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp

private const val MEASURED_TEXTS = 512

/**
 * A spreadsheet's grid. It scrolls both ways, keeps frozen rows and columns in place and draws only what is on
 * the screen, so the length of the sheet costs nothing.
 *
 * One tap selects a cell and a second one asks to edit it. The round handles stretch the selection, a heading
 * selects its whole row or column, and a selected column has a grip for its width. The host owns the values
 * and the selection, and fetches what [onShow] says is on the screen: one block of cells for each part the
 * frozen rows and columns split the sheet into. [onEdit] and [onResize] are left out for someone who may only
 * read. [value] is read while drawing, so what it reads from state is drawn again when it changes.
 *
 * With [records] the same grid is a table: named columns, rows with a box to tick and a line of totals. With an
 * [editor] a field lies over one cell while its value is changed.
 */
@Composable
fun NessieSheetGrid(
    rows: NessieSheetAxis,
    columns: NessieSheetAxis,
    labels: NessieSheetLabels,
    selection: NessieSheetRange?,
    onSelect: (NessieSheetRange) -> Unit,
    value: (NessieSheetCell) -> NessieSheetValue?,
    modifier: Modifier = Modifier,
    people: List<NessieSheetPerson> = emptyList(),
    onEdit: ((NessieSheetCell) -> Unit)? = null,
    onResize: ((IntRange, Double) -> Unit)? = null,
    onShow: (List<NessieSheetRange>) -> Unit = {},
    records: NessieSheetRecords? = null,
    editor: NessieSheetEditor? = null,
) {
    val palette = LocalNessiePalette.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val state = remember { SheetState(scope) }
    val measurer = rememberTextMeasurer(MEASURED_TEXTS)
    val painter = remember(palette, measurer, density) { SheetPainter(palette, measurer) }
    val contents = SheetContents(value, selection, people, onResize != null, records)
    val currentShow by rememberUpdatedState(onShow)
    SideEffect {
        state.onSelect = onSelect
        state.onEdit = onEdit
        state.onResize = onResize
        state.records = records
        state.value = value
    }
    LaunchedEffect(state) {
        snapshotFlow { if (state.view.width > 0) state.view.shown else emptyList() }
            .collect { if (it.isNotEmpty()) currentShow(it) }
    }
    // Column A is on the left in every language, as it is in the file.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        BoxWithConstraints(modifier.fillMaxSize().clipToBounds()) {
            val width = constraints.maxWidth.toDouble()
            val height = constraints.maxHeight.toDouble()
            val scale = with(density) {
                NessieSize.sheetText.value.sp.toPx() / NessieSize.sheetText.value
            }.toDouble()
            val digits = rows.count.toString().length
            val hasTicks = records?.onTick != null
            val hasTotals = records?.footings?.isNotEmpty() == true
            val page = remember(width, height, scale, digits, records == null, hasTicks, hasTotals) {
                val text = NessieSize.sheetText.value
                val line = maxOf(NessieSize.sheetColumnHeader.value * density.density.toDouble(), text * scale * 2)
                // A name opens the menu of its column, so it is as tall as a button.
                val tall = NessieSize.touchTarget.value * density.density.toDouble()
                SheetViewport(
                    width = width,
                    height = height,
                    rowHead = if (hasTicks) with(density) { sheetTicksWidth(rows.count, scale) }
                    else maxOf(NessieSize.sheetRowHeader.value * density.density.toDouble(),
                        (digits * text * DIGIT + NessieSpace.s12.value) * scale),
                    columnHead = if (records == null) line else maxOf(tall, line),
                    margin = tall,
                    footing = if (hasTotals) line else 0.0,
                )
            }
            SideEffect { state.update(page, rows, columns, scale) }
            LaunchedEffect(selection) { state.show(selection) }
            Canvas(Modifier.fillMaxSize()
                .semantics {
                    verticalScrollAxisRange = ScrollAxisRange(
                        { state.view.scroll.y.toFloat() }, { state.view.furthest.y.toFloat() })
                    horizontalScrollAxisRange = ScrollAxisRange(
                        { state.view.scroll.x.toFloat() }, { state.view.furthest.x.toFloat() })
                    scrollBy { x, y -> state.scrollBy(x.toDouble(), y.toDouble()) }
                }
                .pointerInput(state) { state.listen(this) }) {
                painter.draw(this, state.view, contents)
            }
            if (rememberIsHeard()) SheetReading(state, contents, labels)
            editor?.let { open ->
                state.view.placeOf(open.cell)?.let { place -> key(open.cell) { SheetEditorFrame(open, place) } }
            }
        }
    }
}

private const val DIGIT = 0.65

/** Whether a screen reader or another service that needs elements to work with is on. */
@Composable
private fun rememberIsHeard(): Boolean {
    val context = LocalContext.current
    val manager = remember(context) {
        context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    }
    var isHeard by remember(manager) { mutableStateOf(manager?.isEnabled == true) }
    DisposableEffect(manager) {
        val listener = AccessibilityManager.AccessibilityStateChangeListener { isHeard = it }
        manager?.addAccessibilityStateChangeListener(listener)
        onDispose { manager?.removeAccessibilityStateChangeListener(listener) }
    }
    return isHeard
}

/** The drawing has no elements of its own, so each heading and cell on the screen gets an empty one. */
@Composable
private fun SheetReading(state: SheetState, contents: SheetContents, labels: NessieSheetLabels) {
    val strings = LocalNessieStrings.current
    val view = state.view
    val selection = state.selection
    val done = HashSet<String>()
    val records = contents.records
    if (records == null || records.onTick != null) {
        SheetSpot("all", SheetBox(0.0, 0.0, view.rowHead, view.columnHead)) {
            contentDescription = records?.labels?.tickAll ?: labels.all
            if (records != null) selected = records.ticks == NessieSheetRecords.Ticks.All
            onClick { state.activate(SheetHit.Corner); true }
        }
    }
    if (records != null) SheetTotalsReading(state, records)
    for (pane in view.panes.asReversed()) {
        for (column in pane.columns) {
            val width = view.columns.sizeOf(column)
            if (width <= 0 || !done.add("c$column")) continue
            val left = pane.origin.x + view.columns.offsetOf(column)
            SheetSpot("c$column", SheetBox(left, 0.0, width, view.columnHead)) {
                contentDescription = records?.heading(column)?.name
                    ?: (labels.column + " " + NessieSheetCell.columnName(column))
                selected = selection != null && selection.coversRows(view.rows.count) &&
                    column in selection.left..selection.right
                onClick { state.activate(SheetHit.Column(column)); true }
                if (state.onResize != null) {
                    val step = NessieSpace.s12.value.toDouble()
                    customActions = listOf(
                        CustomAccessibilityAction(strings.increase) { state.widen(column, step) },
                        CustomAccessibilityAction(strings.decrease) { state.widen(column, -step) },
                    )
                }
            }
        }
        for (row in pane.rows) {
            val height = view.rows.sizeOf(row)
            if (height <= 0 || !done.add("r$row")) continue
            val top = pane.origin.y + view.rows.offsetOf(row)
            SheetSpot("r$row", SheetBox(0.0, top, view.rowHead, height)) {
                val ticks = records?.takeIf { it.onTick != null }
                contentDescription = (ticks?.labels?.tick ?: labels.row) + " " + row
                selected = ticks?.isTicked?.invoke(row) ?: (selection != null &&
                    selection.coversColumns(view.columns.count) && row in selection.top..selection.bottom)
                onClick { state.activate(SheetHit.Row(row)); true }
            }
        }
    }
    val extensions = listOf(
        CustomAccessibilityAction(labels.extendDown) { state.extend(1, 0) },
        CustomAccessibilityAction(labels.extendUp) { state.extend(-1, 0) },
        CustomAccessibilityAction(labels.extendRight) { state.extend(0, 1) },
        CustomAccessibilityAction(labels.extendLeft) { state.extend(0, -1) },
    )
    for (pane in view.panes.asReversed()) {
        for (row in pane.rows) {
            for (column in pane.columns) {
                val cell = NessieSheetCell(row, column)
                val frame = view.frame(NessieSheetRange(cell), pane)
                if (frame.width <= 0 || frame.height <= 0 || !done.add(cell.name)) continue
                SheetSpot(cell.name, frame) {
                    contentDescription = reading(cell, contents, labels)
                    selected = selection != null && cell in selection
                    onClick { state.activate(SheetHit.Cell(cell)); true }
                    if (selection != null) customActions = extensions
                }
            }
        }
    }
}

@Composable
private fun SheetTotalsReading(state: SheetState, records: NessieSheetRecords) {
    val view = state.view
    if (view.footing <= 0) return
    val done = HashSet<Int>()
    for (pane in view.panes.asReversed()) {
        for (column in pane.columns) {
            val width = view.columns.sizeOf(column)
            if (width <= 0 || !done.add(column)) continue
            val heading = records.heading(column) ?: continue
            val footing = records.footing(column) ?: continue
            val left = pane.origin.x + view.columns.offsetOf(column)
            SheetSpot("f$column", SheetBox(left, view.height - view.footing, width, view.footing)) {
                contentDescription = listOf(heading.name, records.labels.footing, footing.name, footing.text)
                    .filter { it.isNotEmpty() }.joinToString(", ")
                if (records.onFooting != null) onClick { state.activate(SheetHit.Footing(column)); true }
            }
        }
    }
}

/** The name of a cell, its value, the formula behind it, and who else is there. */
private fun reading(cell: NessieSheetCell, contents: SheetContents, labels: NessieSheetLabels): String {
    val value = contents.value(cell)
    val formula = value?.formula?.let { labels.formula + " " + it }
    val people = contents.people.filter { cell in it.range }.map { it.name }
    val name = contents.records?.heading(cell.column)?.let { it.name + ", " + cell.row } ?: cell.name
    return (listOfNotNull(name, value?.text?.ifEmpty { null } ?: labels.empty, formula) + people)
        .joinToString(", ")
}

@Composable
private fun SheetSpot(name: String, frame: SheetBox, properties: SemanticsPropertyReceiver.() -> Unit) {
    val density = LocalDensity.current
    key(name) {
        Box(Modifier
            .absoluteOffset { IntOffset(frame.left.toInt(), frame.top.toInt()) }
            .size(with(density) { frame.width.toFloat().toDp() }, with(density) { frame.height.toFloat().toDp() })
            .semantics(properties = properties))
    }
}

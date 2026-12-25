package works.nessie.ui

import kotlin.math.abs

/** A place on the screen, in pixels. Doubles keep a cell sharp however far down a sheet it is. */
internal data class SheetPoint(val x: Double, val y: Double)

internal data class SheetBox(val left: Double, val top: Double, val width: Double, val height: Double) {
    val right: Double get() = left + width
    val bottom: Double get() = top + height
}

/** What a finger is on. */
internal sealed interface SheetHit {
    data object Corner : SheetHit
    data class Column(val index: Int) : SheetHit
    data class Row(val index: Int) : SheetHit
    data class Cell(val cell: NessieSheetCell) : SheetHit
    data class Footing(val column: Int) : SheetHit
}

/**
 * One of the four parts frozen rows and columns split a sheet into. Each clips the same sheet, moved by its
 * own share of the scrolling. [origin] is where the sheet's own zero point is on the screen for this part.
 */
internal data class SheetPane(
    val clip: SheetBox,
    val origin: SheetPoint,
    val rows: IntRange,
    val columns: IntRange,
    val holdsRows: Boolean,
    val holdsColumns: Boolean,
)

/** Turns cells into places on the screen and back. Nothing here draws. */
internal data class SheetViewport(
    val rows: NessieSheetAxis = NessieSheetAxis(1, 1.0),
    val columns: NessieSheetAxis = NessieSheetAxis(1, 1.0),
    val width: Double = 0.0,
    val height: Double = 0.0,
    /** The width of the row numbers. */
    val rowHead: Double = 0.0,
    /** The height of the column letters. */
    val columnHead: Double = 0.0,
    val scroll: SheetPoint = SheetPoint(0.0, 0.0),
    /** Free space after the last row and column, so a handle there can be held. */
    val margin: Double = 0.0,
    /** The height of the line of totals at the bottom. A spreadsheet has none. */
    val footing: Double = 0.0,
) {
    // Frozen rows and columns never take more than two thirds of a small screen. The rest would be out of reach.
    val frozenRows: Int = fitting(rows, height - columnHead - footing)
    val frozenColumns: Int = fitting(columns, width - rowHead)
    val frozenWidth: Double = columns.offsetOf(frozenColumns + 1)
    val frozenHeight: Double = rows.offsetOf(frozenRows + 1)

    val furthest: SheetPoint = SheetPoint(
        maxOf(0.0, rowHead + columns.length + margin - width),
        maxOf(0.0, columnHead + rows.length + margin + footing - height),
    )

    private fun fitting(axis: NessieSheetAxis, space: Double): Int {
        if (axis.frozen == 0 || space <= 0) return 0
        val limit = space * 2 / 3
        return if (axis.offsetOf(axis.frozen + 1) <= limit) axis.frozen else maxOf(0, axis.indexAt(limit) - 1)
    }

    fun scrolledTo(point: SheetPoint): SheetViewport =
        copy(scroll = SheetPoint(point.x.coerceIn(0.0, furthest.x), point.y.coerceIn(0.0, furthest.y)))

    /** The parts to draw, the scrolling one first and the corner that never moves last. */
    val panes: List<SheetPane> = run {
        val left = rowHead + frozenWidth
        val top = columnHead + frozenHeight
        val across = maxOf(0.0, width - left)
        val down = maxOf(0.0, height - footing - top)
        listOfNotNull(
            pane(SheetBox(left, top, across, down), holdsRows = false, holdsColumns = false),
            pane(SheetBox(left, columnHead, across, frozenHeight), holdsRows = true, holdsColumns = false),
            pane(SheetBox(rowHead, top, frozenWidth, down), holdsRows = false, holdsColumns = true),
            pane(SheetBox(rowHead, columnHead, frozenWidth, frozenHeight), holdsRows = true, holdsColumns = true),
        )
    }

    private fun pane(clip: SheetBox, holdsRows: Boolean, holdsColumns: Boolean): SheetPane? {
        if (clip.width <= 0 || clip.height <= 0) return null
        val origin = SheetPoint(
            if (holdsColumns) rowHead else rowHead - scroll.x,
            if (holdsRows) columnHead else columnHead - scroll.y,
        )
        val top = rows.indexAt(clip.top - origin.y)
        val left = columns.indexAt(clip.left - origin.x)
        val bottom = maxOf(top, rows.indexAt(clip.bottom - origin.y - HALF))
        val right = maxOf(left, columns.indexAt(clip.right - origin.x - HALF))
        return SheetPane(clip, origin, top..bottom, left..right, holdsRows, holdsColumns)
    }

    /** The place of a range inside one part, before that part clips it. */
    fun frame(range: NessieSheetRange, pane: SheetPane): SheetBox {
        val left = columns.offsetOf(range.left)
        val top = rows.offsetOf(range.top)
        return SheetBox(
            pane.origin.x + left,
            pane.origin.y + top,
            columns.offsetOf(range.right + 1) - left,
            rows.offsetOf(range.bottom + 1) - top,
        )
    }

    /** The part that shows a cell, whether or not the cell is scrolled into it. */
    fun paneOf(cell: NessieSheetCell): SheetPane? {
        val holdsRows = cell.row <= frozenRows
        val holdsColumns = cell.column <= frozenColumns
        return panes.firstOrNull { it.holdsRows == holdsRows && it.holdsColumns == holdsColumns }
    }

    /** The cells on the screen, for whoever fetches them: one block for each part. */
    val shown: List<NessieSheetRange>
        get() = panes.map { NessieSheetRange(it.rows.first, it.columns.first, it.rows.last, it.columns.last) }

    private fun rowAt(y: Double): Int {
        val place = y - columnHead
        return rows.indexAt(if (place < frozenHeight) place else place + scroll.y)
    }

    private fun columnAt(x: Double): Int {
        val place = x - rowHead
        return columns.indexAt(if (place < frozenWidth) place else place + scroll.x)
    }

    fun hit(point: SheetPoint): SheetHit = when {
        footing > 0 && point.y >= height - footing ->
            SheetHit.Footing(if (point.x < rowHead) 0 else columnAt(point.x))
        point.x < rowHead && point.y < columnHead -> SheetHit.Corner
        point.y < columnHead -> SheetHit.Column(columnAt(point.x))
        point.x < rowHead -> SheetHit.Row(rowAt(point.y))
        else -> SheetHit.Cell(NessieSheetCell(rowAt(point.y), columnAt(point.x)))
    }

    /** The cell nearest to a finger, also when the finger is over the headings. */
    fun nearest(point: SheetPoint): NessieSheetCell = NessieSheetCell(
        rowAt(point.y.coerceIn(columnHead, maxOf(columnHead, height - footing))),
        columnAt(point.x.coerceIn(rowHead, maxOf(rowHead, width))),
    )

    /** The same view, scrolled as little as possible so a cell can be seen whole. */
    fun revealing(cell: NessieSheetCell): SheetViewport {
        val x = if (cell.column <= frozenColumns) scroll.x else reveal(
            columns.offsetOf(cell.column), columns.sizeOf(cell.column), scroll.x, frozenWidth, width - rowHead,
        )
        val y = if (cell.row <= frozenRows) scroll.y else reveal(
            rows.offsetOf(cell.row), rows.sizeOf(cell.row), scroll.y, frozenHeight, height - columnHead - footing,
        )
        return scrolledTo(SheetPoint(x, y))
    }

    private fun reveal(start: Double, length: Double, from: Double, lead: Double, space: Double): Double = when {
        start < from + lead || length > space - lead -> start - lead
        start + length > from + space -> start + length - space
        else -> from
    }

    /** The middle of the two round handles of a selection. Null for one that is off the screen. */
    fun handles(range: NessieSheetRange): Pair<SheetPoint?, SheetPoint?> {
        if (range.coversRows(rows.count) || range.coversColumns(columns.count)) return null to null
        val first = corner(range.first) { SheetPoint(it.left, it.top) }
        return first to corner(range.last) { SheetPoint(it.right, it.bottom) }
    }

    private fun corner(cell: NessieSheetCell, pick: (SheetBox) -> SheetPoint): SheetPoint? {
        val part = paneOf(cell) ?: return null
        val place = pick(frame(NessieSheetRange(cell), part))
        val clip = part.clip
        val inside = place.x in clip.left - 1..clip.right + 1 && place.y in clip.top - 1..clip.bottom + 1
        return if (inside) place else null
    }

    /** Where a cell is, for a field laid over it. Null while its part of the sheet has no room at all. */
    fun placeOf(cell: NessieSheetCell): SheetPlace? =
        paneOf(cell)?.let { SheetPlace(frame(NessieSheetRange(cell), it), it.clip) }

    /** The column whose trailing edge is nearest to a place in the headings, within reach of a finger. */
    fun columnWithEdgeAt(x: Double, reach: Double): Int? = panes.flatMap { it.columns }.distinct()
        .filter { columns.sizeOf(it) > 0 }
        .mapNotNull { column -> edgeOf(column)?.let { column to abs(it - x) } }
        .filter { it.second < reach }
        .minByOrNull { it.second }?.first

    /** The trailing edge of a column on the screen, where its width can be dragged. */
    fun edgeOf(column: Int): Double? {
        val still = column <= frozenColumns
        val place = rowHead + columns.offsetOf(column + 1) - if (still) 0.0 else scroll.x
        val start = rowHead + if (still) 0.0 else frozenWidth
        return if (place in start..width + 1) place else null
    }

    private companion object {
        const val HALF = 0.5
    }
}

package works.nessie.ui

import androidx.compose.ui.geometry.Offset

/** The cells one box of a grid takes. */
private class DrawnCell(val place: DrawnPlace, val column: Int, val span: Int, val row: Int, val rows: Int) {
    val across get() = column until column + span
    val down get() = row until row + rows
}

private fun FloatArray.over(range: IntRange, gap: Float): Float =
    range.fold(0f) { sum, index -> sum + this[index] } + gap * (range.count() - 1)

/** How wide a grid wants to be. */
internal fun DrawnLayout.gridWanted(place: DrawnPlace, narrow: Boolean): Float {
    val box = place.box
    val gap = box.gapAcross
    if (box.columns != null) {
        val count = if (narrow) 1 else maxOf(1, place.flow.size)
        return (box.columns.least.value(null) ?: 0f) * count + gap * (count - 1)
    }
    val tracks = tracksOf(box, 0f)
    val widths = contentWidths(cellsOf(place, tracks.size), tracks.size, gap, narrow)
    var share = 0f
    tracks.forEachIndexed { index, track ->
        track.size?.value(null)?.let { widths[index] = it }
        track.least?.value(null)?.let { widths[index] = maxOf(widths[index], it) }
        if (track.share != null && track.share > 0) share = maxOf(share, widths[index] / track.share)
    }
    if (!narrow) {
        tracks.forEachIndexed { index, track ->
            if (track.share != null && track.share > 0) widths[index] = share * track.share
        }
    }
    return widths.over(widths.indices, gap)
}

/** Returns the height of the content. Rows share out what a known height, or the least one, leaves over. */
internal fun DrawnLayout.grid(place: DrawnPlace, inner: Float, room: Float?, least: Float): Float {
    val box = place.box
    val across = box.gapAcross
    val down = box.gapDown
    val tracks = tracksOf(box, inner)
    val cells = cellsOf(place, tracks.size)
    val widths = columnWidths(box, tracks, cells, inner)
    // `align` is about the height only; a box that goes by its content says so itself.
    fun own(cell: DrawnCell): Float = width(cell.place, widths.over(cell.across, across))
    val heights = FloatArray(cells.maxOfOrNull { it.row + it.rows } ?: 0)
    box.rowHeights?.forEachIndexed { index, height -> if (index < heights.size) heights[index] = height }
    cells.sortedBy { it.rows }.forEach { cell ->
        val whole = widths.over(cell.across, across)
        val wide = own(cell)
        val content = height(cell.place, wide, null, whole) ?: tall(cell.place, wide, whole)
        val tall = content + cell.place.margins(whole).down
        val have = heights.over(cell.down, down)
        if (tall > have) heights[cell.row + cell.rows - 1] += tall - have
    }
    if (heights.isNotEmpty() && box.rowHeights == null) {
        val more = ((room ?: least) - heights.over(heights.indices, down)) / heights.size
        if (more > 0) heights.indices.forEach { heights[it] += more }
    }
    val lefts = widths.starts(across)
    val tops = heights.starts(down)
    cells.forEach { cell ->
        val child = cell.place
        val whole = widths.over(cell.across, across)
        val margin = child.margins(whole)
        val wide = own(cell)
        val space = heights.over(cell.down, down)
        val stand = child.standInGrid(box)
        val asked = height(child, wide, space, whole)
            ?: if (stand == DrawnAlign.Stretch) child.clampedDown(space - margin.down, space, whole) else null
        settle(child, wide, asked, whole)
        val spare = space - child.size.height - margin.down
        val low = if (stand == DrawnAlign.Center) spare / 2 else if (stand == DrawnAlign.End) spare else 0f
        val free = maxOf(0f, whole - wide - margin.across)
        val side = if (!child.springs(3)) 0f else if (child.springs(1)) free / 2 else free
        child.origin = Offset(lefts[cell.column] + margin.left + side, tops[cell.row] + margin.top + low)
    }
    return if (heights.isEmpty()) 0f else heights.over(heights.indices, down)
}

private fun DrawnPlace.standInGrid(grid: DrawnBox): DrawnAlign = box.stand ?: grid.align ?: DrawnAlign.Stretch

private fun FloatArray.starts(gap: Float): FloatArray {
    var next = 0f
    return FloatArray(size) { index -> next.also { next += this[index] + gap } }
}

// Columns

private fun tracksOf(box: DrawnBox, inner: Float): List<DrawnTrack> {
    val columns = box.columns ?: return box.tracks.ifEmpty { listOf(DrawnTrack(share = 1f)) }
    val least = maxOf(1f, columns.least.value(inner) ?: inner)
    val fits = maxOf(1, ((inner + box.gapAcross) / (least + box.gapAcross)).toInt())
    return List(if (columns.keep) fits else minOf(fits, maxOf(1, box.children.size))) { DrawnTrack(share = 1f) }
}

/** Puts every box in the first free cells after the one before it, unless it names its own. */
private fun cellsOf(place: DrawnPlace, count: Int): List<DrawnCell> {
    val taken = HashSet<Pair<Int, Int>>()
    var column = 0
    var row = 0
    return place.flow.map { child ->
        val span = child.box.span.coerceIn(1, count)
        val rows = child.box.rows.coerceIn(1, 1000)
        val named = child.box.column?.let { (it - 1).coerceIn(0, count - span) }
        fun free() = (row until row + rows).none { down ->
            (column until column + span).any { across -> down to across in taken }
        }
        val asked = child.box.row
        if (asked != null) {
            row = maxOf(0, asked - 1)
            column = named ?: 0
            while (named == null && column + span < count && !free()) column += 1
        } else if (named != null) {
            if (named < column) row += 1
            column = named
            while (!free()) row += 1
        } else {
            while (column + span > count || !free()) {
                column += 1
                if (column + span > count) {
                    column = 0
                    row += 1
                }
            }
        }
        val cell = DrawnCell(child, column, span, row, rows)
        cell.down.forEach { down -> cell.across.forEach { across -> taken += down to across } }
        column += span
        cell
    }
}

private fun DrawnLayout.contentWidths(
    cells: List<DrawnCell>, count: Int, gap: Float, narrow: Boolean,
): FloatArray {
    val widths = FloatArray(count)
    cells.sortedBy { it.span }.forEach { cell ->
        val own = (if (narrow) least(cell.place) else wanted(cell.place, false)) + cell.place.margins(null).across
        val more = (own - widths.over(cell.across, gap)) / cell.span
        if (more > 0) cell.across.forEach { widths[it] += more }
    }
    return widths
}

private fun DrawnLayout.columnWidths(
    box: DrawnBox, tracks: List<DrawnTrack>, cells: List<DrawnCell>, inner: Float,
): FloatArray {
    val gap = box.gapAcross
    val least = contentWidths(cells, tracks.size, gap, narrow = true)
    val most = contentWidths(cells, tracks.size, gap, narrow = false)
    val widths = FloatArray(tracks.size) { tracks[it].size?.value(inner) ?: 0f }
    val loose = tracks.indices.filter { tracks[it].size == null && tracks[it].share == null }
    val shared = tracks.indices.filter { tracks[it].share != null }
    val free = inner - widths.over(widths.indices, gap)
    // Columns that go by their content: all of it when it fits, else between the narrowest and the widest.
    val narrow = loose.fold(0f) { sum, index -> sum + least[index] }
    val wide = loose.fold(0f) { sum, index -> sum + most[index] }
    val share = free - shared.fold(0f) { sum, index -> sum + least[index] }
    val ease = if (wide > narrow) ((share - narrow) / (wide - narrow)).coerceIn(0f, 1f) else 1f
    loose.forEach { widths[it] = least[it] + (most[it] - least[it]) * ease }
    val left = free - loose.fold(0f) { sum, index -> sum + widths[index] }
    if (shared.isEmpty()) {
        if (left > 0) loose.forEach { index ->
            widths[index] += if (box.table && wide > 0) left * most[index] / wide else left / loose.size
        }
        return widths
    }
    divide(tracks, shared, left, widths) { index -> tracks[index].least?.value(inner) ?: least[index] }
    return widths
}

/** Shares out what is left. A share smaller than what stands in it grows to that; the others divide the rest. */
private fun divide(
    tracks: List<DrawnTrack>, shared: List<Int>, left: Float, widths: FloatArray, floor: (Int) -> Float,
) {
    var open = shared
    var remaining = left
    while (open.isNotEmpty()) {
        val total = maxOf(open.fold(0f) { sum, index -> sum + (tracks[index].share ?: 0f) }, 0.0001f)
        val each = maxOf(0f, remaining) / total
        val tight = open.filter { floor(it) > each * (tracks[it].share ?: 0f) + 0.01f }
        if (tight.isEmpty()) {
            open.forEach { widths[it] = each * (tracks[it].share ?: 0f) }
            return
        }
        tight.forEach { index ->
            widths[index] = floor(index)
            remaining -= widths[index]
        }
        open = open - tight.toSet()
    }
}

package works.nessie.ui

// Where the tiles of an arrange grid go: the same rules in the three halves, tested on their own.
// Tiles rise as far as they can, and a tile in the way of the one just moved is pushed down.

/** A tile's place and size in grid cells, with the sizes it may take. [title] is read out with its controls. */
data class NessieArrangeItem(
    val id: String,
    val title: String,
    val column: Int,
    val row: Int,
    val width: Int,
    val height: Int,
    val minWidth: Int = 1,
    val maxWidth: Int = 12,
    val minHeight: Int = 1,
    val maxHeight: Int = 40,
)

enum class NessieArrangeStep { Up, Down, Left, Right }

private fun NessieArrangeItem.sharesColumns(other: NessieArrangeItem) =
    column < other.column + other.width && other.column < column + width

private fun NessieArrangeItem.overlaps(other: NessieArrangeItem) =
    sharesColumns(other) && row < other.row + other.height && other.row < row + height

/** The order a person reads the tiles in: row by row. */
internal fun arrangeOrder(items: List<NessieArrangeItem>): List<NessieArrangeItem> =
    items.sortedWith(compareBy({ it.row }, { it.column }))

/** Closes gaps and ends overlaps. [first] wins its row against a tile that starts on the same one. */
internal fun arrangeSettled(items: List<NessieArrangeItem>, first: String? = null): List<NessieArrangeItem> {
    val order = items.sortedWith(compareBy({ it.row }, { if (it.id == first) 0 else 1 }, { it.column }))
    val placed = mutableListOf<NessieArrangeItem>()
    for (start in order) {
        var item = start
        while (placed.any { item.overlaps(it) }) item = item.copy(row = item.row + 1)
        while (item.row > 0) {
            val higher = item.copy(row = item.row - 1)
            if (placed.any { higher.overlaps(it) }) break
            item = higher
        }
        placed.add(item)
    }
    val settled = placed.associateBy { it.id }
    return items.map { settled[it.id] ?: it }
}

private fun List<NessieArrangeItem>.replacing(next: NessieArrangeItem) = map { if (it.id == next.id) next else it }

/** One step: past the tile above or below it, or one column across. */
internal fun arrangeStepped(
    items: List<NessieArrangeItem>, id: String, step: NessieArrangeStep, columns: Int,
): List<NessieArrangeItem> {
    val item = items.firstOrNull { it.id == id } ?: return items
    val others = items.filter { it.id != id && item.sharesColumns(it) }
    return when (step) {
        NessieArrangeStep.Up -> {
            val above = others.filter { it.row < item.row }.maxByOrNull { it.row } ?: return items
            arrangeSettled(items.replacing(item.copy(row = above.row)), id)
        }
        NessieArrangeStep.Down -> {
            val below = others.filter { it.row > item.row }.minByOrNull { it.row } ?: return items
            arrangeSettled(items.replacing(below.copy(row = item.row)), below.id)
        }
        NessieArrangeStep.Left, NessieArrangeStep.Right -> {
            val by = if (step == NessieArrangeStep.Left) -1 else 1
            val column = (item.column + by).coerceIn(0, maxOf(columns - item.width, 0))
            if (column == item.column) items else arrangeSettled(items.replacing(item.copy(column = column)), id)
        }
    }
}

/**
 * A tile let go at a cell: above a tile whose upper half it is over, below one whose lower half it is.
 * The others count where they stand once it has left, so carrying it past one is enough to trade places.
 */
internal fun arrangeDropped(
    items: List<NessieArrangeItem>, id: String, column: Int, row: Int, columns: Int,
): List<NessieArrangeItem> {
    val item = items.firstOrNull { it.id == id } ?: return items
    val placed = item.copy(column = column.coerceIn(0, maxOf(columns - item.width, 0)))
    val others = arrangeSettled(items.filter { it.id != id })
    var target = maxOf(row, 0)
    for (other in others) {
        if (!placed.sharesColumns(other)) continue
        if (target < other.row || target >= other.row + other.height) continue
        target = if (target * 2 <= other.row * 2 + other.height) other.row else other.row + other.height
    }
    val left = others.associateBy { it.id }
    return arrangeSettled(items.map { left[it.id] ?: placed.copy(row = target) }, id)
}

/** A new size, held to the tile's limits; a tile at the right edge grows to the left. */
internal fun arrangeResized(
    items: List<NessieArrangeItem>, id: String, width: Int, height: Int, columns: Int,
): List<NessieArrangeItem> {
    val item = items.firstOrNull { it.id == id } ?: return items
    val wide = width.coerceAtLeast(minOf(item.minWidth, columns)).coerceAtMost(minOf(item.maxWidth, columns))
    val next = item.copy(
        width = wide,
        height = height.coerceAtLeast(item.minHeight).coerceAtMost(item.maxHeight),
        column = minOf(item.column, columns - wide),
    )
    return arrangeSettled(items.replacing(next), id)
}

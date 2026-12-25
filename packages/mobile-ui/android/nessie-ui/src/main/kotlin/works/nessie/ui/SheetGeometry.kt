package works.nessie.ui

/** One cell of a sheet. Rows and columns count from 1, as their headings do. */
data class NessieSheetCell(val row: Int, val column: Int) {
    /** The name people write in a formula: `B4`. */
    val name: String get() = columnName(column) + row

    companion object {
        /** The letters of a column: `A`, `Z`, `AA`, `XFD`. */
        fun columnName(column: Int): String {
            var rest = maxOf(1, column)
            val letters = StringBuilder()
            while (rest > 0) {
                val digit = (rest - 1) % LETTERS
                letters.append('A' + digit)
                rest = (rest - 1 - digit) / LETTERS
            }
            return letters.reverse().toString()
        }

        private const val LETTERS = 26
    }
}

/** A block of cells. Both ends are part of it, and [first] is always the top left one. */
class NessieSheetRange(top: Int, left: Int, bottom: Int, right: Int) {
    val top: Int = minOf(top, bottom)
    val left: Int = minOf(left, right)
    val bottom: Int = maxOf(top, bottom)
    val right: Int = maxOf(left, right)

    constructor(first: NessieSheetCell, second: NessieSheetCell = first) :
        this(first.row, first.column, second.row, second.column)

    val first: NessieSheetCell get() = NessieSheetCell(top, left)
    val last: NessieSheetCell get() = NessieSheetCell(bottom, right)
    val isOneCell: Boolean get() = top == bottom && left == right

    /** `B4` for one cell and `B4:C9` for more. */
    val name: String get() = if (isOneCell) first.name else first.name + ":" + last.name

    operator fun contains(cell: NessieSheetCell): Boolean = cell.row in top..bottom && cell.column in left..right

    internal fun coversRows(count: Int): Boolean = top == 1 && bottom >= count
    internal fun coversColumns(count: Int): Boolean = left == 1 && right >= count

    override fun equals(other: Any?): Boolean = other is NessieSheetRange &&
        top == other.top && left == other.left && bottom == other.bottom && right == other.right

    override fun hashCode(): Int = ((top * 31 + left) * 31 + bottom) * 31 + right

    override fun toString(): String = name
}

/** Neighbouring rows or columns of one size. A size of 0 hides them. */
data class NessieSheetRun(val start: Int, val end: Int, val size: Double)

/**
 * The sizes of the rows, or of the columns, in dp. Only what differs from the [standard] size is listed, so
 * ten thousand rows cost no more than ten. The first [frozen] ones stay in place while the rest scroll.
 */
class NessieSheetAxis(count: Int, val standard: Double, runs: List<NessieSheetRun> = emptyList(), frozen: Int = 0) {
    val count: Int = maxOf(1, count)
    val frozen: Int = frozen.coerceIn(0, this.count)
    val runs: List<NessieSheetRun>
    private val starts: DoubleArray

    init {
        val kept = mutableListOf<NessieSheetRun>()
        val edges = mutableListOf<Double>()
        var next = 1
        var edge = 0.0
        for (run in runs.sortedBy { it.start }) {
            val start = maxOf(run.start, next)
            val end = minOf(run.end, this.count)
            if (start > end) continue
            edge += (start - next) * standard
            kept.add(NessieSheetRun(start, end, maxOf(0.0, run.size)))
            edges.add(edge)
            edge += (end - start + 1) * maxOf(0.0, run.size)
            next = end + 1
        }
        this.runs = kept
        starts = edges.toDoubleArray()
    }

    /** The same rows or columns, drawn larger or smaller. */
    internal fun scaled(scale: Double): NessieSheetAxis =
        NessieSheetAxis(count, standard * scale, runs.map { it.copy(size = it.size * scale) }, frozen)

    /** The same rows or columns with some of them at another size. */
    internal fun resized(range: IntRange, size: Double): NessieSheetAxis {
        val others = runs.flatMap { run ->
            listOf(run.copy(end = minOf(run.end, range.first - 1)), run.copy(start = maxOf(run.start, range.last + 1)))
        }.filter { it.start <= it.end }
        return NessieSheetAxis(count, standard, others + NessieSheetRun(range.first, range.last, size), frozen)
    }

    /** Everything the sheet holds in this direction. */
    val length: Double get() = offsetOf(count + 1)

    /** The distance from the first one to this one's leading edge. */
    fun offsetOf(index: Int): Double {
        val place = index.coerceIn(1, count + 1)
        val near = lastRun { runs[it].start < place }
        if (near < 0) return (place - 1) * standard
        val run = runs[near]
        val inside = (minOf(place, run.end + 1) - run.start) * run.size
        return starts[near] + inside + maxOf(0, place - run.end - 1) * standard
    }

    fun sizeOf(index: Int): Double {
        val near = lastRun { runs[it].start <= index }
        return if (near >= 0 && index <= runs[near].end) runs[near].size else standard
    }

    /** The one a distance falls on. Hidden ones have no width, so none is ever returned from the middle. */
    fun indexAt(distance: Double): Int {
        if (distance <= 0 || standard <= 0) return if (sizeOf(1) > 0) 1 else step(1, 1)
        val near = lastRun { starts[it] <= distance }
        if (near < 0) return minOf(count, 1 + (distance / standard).toInt())
        val run = runs[near]
        val inside = distance - starts[near]
        val whole = (run.end - run.start + 1) * run.size
        if (inside < whole) return minOf(run.end, run.start + (inside / run.size).toInt())
        return minOf(count, run.end + 1 + ((inside - whole) / standard).toInt())
    }

    /** The next one a person can see in a direction, or the same one at the edge of the sheet. */
    fun step(from: Int, by: Int): Int {
        var next = from + by
        while (next in 1..count) {
            if (sizeOf(next) > 0) return next
            val run = runs.firstOrNull { next in it.start..it.end } ?: return next
            next = if (by > 0) run.end + 1 else run.start - 1
        }
        return from
    }

    private inline fun lastRun(matches: (Int) -> Boolean): Int {
        var low = 0
        var high = runs.size
        while (low < high) {
            val middle = (low + high) / 2
            if (matches(middle)) low = middle + 1 else high = middle
        }
        return low - 1
    }

    override fun equals(other: Any?): Boolean = other is NessieSheetAxis && count == other.count &&
        standard == other.standard && frozen == other.frozen && runs == other.runs

    override fun hashCode(): Int = ((count * 31 + standard.hashCode()) * 31 + frozen) * 31 + runs.hashCode()
}

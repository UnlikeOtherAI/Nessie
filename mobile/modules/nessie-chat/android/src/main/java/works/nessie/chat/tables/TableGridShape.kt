package works.nessie.chat

// The shape of a table's grid: how wide a column is, what order the columns stand in, and which rows
// it shows (`column-types.ts`, `column-order.ts` and `useGridRows.ts` on the web).
// The same rules live in ios/Tables/TableGridShape.swift.

internal object TableGridShape {
    /** How narrow and how wide a column can be dragged. */
    val widths: ClosedFloatingPointRange<Double> = 60.0..2_000.0

    /** How many rows before the end the next page is read. */
    const val AHEAD = 40

    /** The new one-based start of an intact selection, or null if it lost or gained any cells. */
    fun <T> spanStart(first: Int, last: Int, before: List<T>, after: List<T>, id: (T) -> String): Int? {
        if (first < 1 || last < first || last > before.size) return null
        val start = first - 1
        val target = id(before[start])
        val next = if (start in after.indices && id(after[start]) == target) start
        else after.indexOfFirst { id(it) == target }
        if (next < 0 || next + last - first >= after.size) return null
        for (offset in 0..(last - first)) {
            if (id(after[next + offset]) != id(before[start + offset])) return null
        }
        return next + 1
    }

    private val scheme = Regex("^[a-z][a-z0-9+.-]*:", RegexOption.IGNORE_CASE)

    /** A column's width before anybody drags it: its type's, or wide enough to read its whole name. */
    fun firstWidth(type: TableColumnType, name: String): Double {
        val standard = when (type) {
            TableColumnType.TEXT -> 200.0
            TableColumnType.MULTILINE -> 260.0
            TableColumnType.DECIMAL -> 130.0
            TableColumnType.INTEGER -> 120.0
            TableColumnType.BOOLEAN -> 96.0
            TableColumnType.DATE -> 140.0
            TableColumnType.INSTANT -> 190.0
            TableColumnType.CHOICE, TableColumnType.PHONE -> 160.0
            TableColumnType.EMAIL, TableColumnType.URL -> 220.0
        }
        return maxOf(standard, minOf(320.0, name.length * 8.0 + 76.0))
    }

    /** The width a column is drawn at: the one kept for it, within what a column may be. */
    fun width(kept: Double?, type: TableColumnType, name: String): Double =
        kept?.coerceIn(widths) ?: firstWidth(type, name)

    /** The order of the columns with one of them moved to where another stands. Hidden columns keep
     * their places, so moving past a neighbour on the screen may pass several in the table. */
    fun moved(order: List<String>, column: String, onto: String): List<String> {
        val from = order.indexOf(column)
        val place = order.indexOf(onto)
        if (from < 0 || place < 0 || from == place) return order
        val next = (order - column).toMutableList()
        next.add(next.indexOf(onto) + (if (from < place) 1 else 0), column)
        return next
    }

    /** The order with a column just made put beside the one it was inserted from. */
    fun inserted(order: List<String>, made: String, beside: String, after: Boolean): List<String> {
        val next = (order - made).toMutableList()
        val index = next.indexOf(beside)
        next.add(if (index < 0) next.size else if (after) index + 1 else index, made)
        return next
    }

    /** The rows read, then the ones added here that no read has brought yet. */
    fun rows(read: List<TableRow>, added: List<TableRow>): List<TableRow> {
        if (added.isEmpty()) return read
        val known = read.map { it.id }.toSet()
        return read + added.filter { it.id !in known }
    }

    /** Where a link or an email address leads; a bare domain gets a scheme. Any scheme but the web's
     * own leads nowhere: a cell is written by whoever may edit the table. */
    fun address(type: TableColumnType, value: TableCell): String? {
        val text = value.text?.trim().orEmpty()
        return when {
            text.isEmpty() -> null
            type == TableColumnType.EMAIL -> "mailto:$text"
            type != TableColumnType.URL -> null
            text.startsWith("https://", ignoreCase = true) || text.startsWith("http://", ignoreCase = true) -> text
            else -> if (scheme.containsMatchIn(text)) null else "https://$text"
        }
    }
}

/** "Filter by this column": a condition on the column, added to the filter, for the Filter sheet to finish. */
internal fun tableFilterWithColumn(filter: TablePredicate?, key: String): TablePredicate {
    val condition = TablePredicate.Field(TableFieldPredicate(key, TableComparison.IS_NOT_NULL))
    return when (filter) {
        null -> condition
        is TablePredicate.All -> TablePredicate.All(filter.items + condition)
        else -> TablePredicate.All(listOf(filter, condition))
    }
}

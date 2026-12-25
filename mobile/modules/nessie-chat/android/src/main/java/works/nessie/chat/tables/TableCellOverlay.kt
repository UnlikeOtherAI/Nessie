package works.nessie.chat

// The cells this device has changed that a read has not brought back yet (`cell-overlay.ts` on the web).
// The grid draws a change the moment it is made and saves it behind; until the rows are read again the
// value shown is the one typed, whatever an earlier read still holds. A cell leaves once a read carries
// its row at the version the save answered with, or at once when the save was refused.
// The same rules live in ios/Tables/TableCellOverlay.swift.

internal data class TableCellOverlay(private val cells: Map<String, Map<String, Pending>> = emptyMap()) {
    /** One changed cell: the value shown, which change it was, and the version its save answered with. */
    data class Pending(val value: TableCell, val change: Int, val savedAt: Int? = null) {
        /** A read has caught up: its row is at or past the version the save answered with. */
        fun isCaughtUpBy(row: TableRow): Boolean = savedAt != null && row.version >= savedAt
    }

    val isEmpty: Boolean get() = cells.isEmpty()

    /** The cell is waiting for its save to be answered. */
    fun isWaiting(rowId: String, key: String): Boolean {
        val held = cells[rowId]?.get(key) ?: return false
        return held.savedAt == null
    }

    /** Shows a value in this cell now; a later change to the same cell replaces it. */
    fun put(rowId: String, key: String, value: TableCell, change: Int): TableCellOverlay =
        holding(rowId, key, Pending(value, change))

    /** The save of a change was accepted: shown until a read carries that version. */
    fun saved(rowId: String, key: String, change: Int, version: Int): TableCellOverlay =
        changing(rowId, key, change) { it.copy(savedAt = version) }

    /** The save of a change was refused: the cell shows what the rows hold again. */
    fun drop(rowId: String, key: String, change: Int): TableCellOverlay = changing(rowId, key, change) { null }

    /** Someone else's change was found first: the cell shows theirs until a read brings it. */
    fun yieldTo(row: TableRow, key: String, change: Int): TableCellOverlay =
        changing(row.id, key, change) { Pending(row.values[key] ?: TableCell.Empty, change, row.version) }

    /** Leaves out the cells a read has caught up with. */
    fun pruned(rows: List<TableRow>): TableCellOverlay {
        if (isEmpty) return this
        val left = cells.toMutableMap()
        for (row in rows) {
            val held = left[row.id]?.filterValues { !it.isCaughtUpBy(row) } ?: continue
            if (held.isEmpty()) left -= row.id else left[row.id] = held
        }
        return TableCellOverlay(left)
    }

    /** The rows as the person sees them: each read row with this device's changes over it. A row carries
     * the version its last save answered with, which is the one the next save of it must name. */
    fun appliedTo(rows: List<TableRow>): List<TableRow> {
        if (isEmpty) return rows
        return rows.map { row ->
            val held = cells[row.id]?.filterValues { !it.isCaughtUpBy(row) }.orEmpty()
            if (held.isEmpty()) row
            else row.copy(
                version = maxOf(row.version, held.values.maxOf { it.savedAt ?: 0 }),
                values = row.values + held.mapValues { it.value.value },
            )
        }
    }

    /** What becomes of one change; a later one to the same cell is left alone. */
    private fun changing(rowId: String, key: String, change: Int, next: (Pending) -> Pending?): TableCellOverlay {
        val held = cells[rowId]?.get(key)
        return if (held?.change == change) holding(rowId, key, next(held)) else this
    }

    private fun holding(rowId: String, key: String, pending: Pending?): TableCellOverlay {
        val row = cells[rowId].orEmpty()
        val next = if (pending == null) row - key else row + (key to pending)
        return TableCellOverlay(if (next.isEmpty()) cells - rowId else cells + (rowId to next))
    }
}

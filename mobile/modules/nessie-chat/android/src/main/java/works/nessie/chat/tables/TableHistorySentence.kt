package works.nessie.chat

// One history entry as a sentence (`history-sentence.ts` on the web): who did what, naming the row
// by its first column. Each sentence is one whole translated phrase in `transfer.history.change.*`.

/** What a sentence needs to name things: columns by id (removed ones too) and rows by their first column. */
internal class TableHistoryNames(
    val column: (String) -> TableColumn?,
    val rowName: (String) -> String?,
    /** A changed cell's value as it reads, "blank" when there is none. */
    val cellText: (TableColumn?, TableCell) -> String,
    val actor: String,
    val aRow: String,
    val aColumn: String,
)

/** What a Restore on the entry puts back. */
internal sealed class TableHistoryRestore {
    data class Rows(val ids: List<String>) : TableHistoryRestore()
    data class Column(val columnId: String) : TableHistoryRestore()
}

/** The rows "Show these rows" filters the table to, with the search the change carried. */
internal data class TableHistoryRows(val filter: TablePredicate, val search: String)

internal data class TableHistorySentence(
    /** The key under `transfer.history.change.`. */
    val key: String,
    val values: Map<String, String>,
    /** Set where the phrase takes a plural. */
    val count: Int? = null,
    /** The row the sentence names. */
    val rowId: String? = null,
    val showRows: TableHistoryRows? = null,
    val restore: TableHistoryRestore? = null,
)

internal fun tableHistorySentence(entry: TableHistoryEntry, names: TableHistoryNames): TableHistorySentence = when {
    entry.kind.isTable -> tableSentence(entry, names)
    entry.kind.isColumn -> columnSentence(entry, names)
    else -> rowsSentence(entry, names)
}

/** The rows on a page of history that a sentence names by their first column: at most 100. */
internal fun tableHistoryNamedRows(entries: List<TableHistoryEntry>): List<String> =
    entries.filter { it.rowCount == 1 }.mapNotNull { entry ->
        when (entry.kind) {
            TableChangeKind.ROWS_UPDATE -> entry.detail.cells.orEmpty().map { it.rowId }.distinct().singleOrNull()
            TableChangeKind.ROWS_INSERT -> entry.detail.rowIds?.firstOrNull()
            else -> null
        }
    }.distinct().take(100)

/** The name a table or column had and has, when its name is all that changed. */
private fun renamed(entry: TableHistoryEntry): Pair<String, String>? {
    val fields = entry.detail.fields ?: return null
    val change = fields["name"]?.takeIf { fields.size == 1 } ?: return null
    return (change.before as? String).orEmpty() to (change.after as? String).orEmpty()
}

private fun tableSentence(entry: TableHistoryEntry, names: TableHistoryNames): TableHistorySentence {
    val actor = mapOf("actor" to names.actor)
    return when (entry.kind) {
        TableChangeKind.TABLE_CREATE -> TableHistorySentence("tableCreate", actor)
        TableChangeKind.TABLE_DELETE -> TableHistorySentence("tableDelete", actor)
        TableChangeKind.TABLE_RESTORE -> TableHistorySentence("tableRestore", actor)
        else -> {
            val after = renamed(entry)?.second.orEmpty()
            if (after.isNotEmpty()) TableHistorySentence("tableRename", actor + ("name" to after))
            else TableHistorySentence("tableUpdate", actor)
        }
    }
}

/** A column whose name is gone takes the sentence of its own, "removed a column". */
private fun columnSentence(entry: TableHistoryEntry, names: TableHistoryNames): TableHistorySentence {
    val actor = mapOf("actor" to names.actor)
    val columnId = entry.detail.columnId
    val named = columnId?.let { names.column(it)?.name }
    fun about(key: String) =
        if (named == null) TableHistorySentence(key + "Unnamed", actor)
        else TableHistorySentence(key, actor + ("column" to named))
    return when (entry.kind) {
        TableChangeKind.COLUMN_ADD -> about("columnAdd")
        TableChangeKind.COLUMN_RESTORE -> about("columnRestore")
        TableChangeKind.COLUMN_REMOVE -> about("columnRemove").copy(
            restore = columnId?.takeIf { entry.restorable }?.let { TableHistoryRestore.Column(it) },
        )
        else -> {
            val change = renamed(entry)
            when {
                columnId == null && entry.detail.fields?.containsKey("order") == true ->
                    TableHistorySentence("columnOrder", actor)
                change != null && change.first.isNotEmpty() && change.second.isNotEmpty() -> TableHistorySentence(
                    "columnRename", actor + ("before" to change.first) + ("after" to change.second),
                )
                else -> about("columnUpdate")
            }
        }
    }
}

/** The rows an entry names: by id when it kept them, else its filter and search. */
private fun rowsOf(entry: TableHistoryEntry): TableHistoryRows? {
    val ids = entry.detail.rowIds
    if (!ids.isNullOrEmpty()) return TableHistoryRows(tableRowIdsPredicate(ids), "")
    return entry.detail.filter?.let { TableHistoryRows(it, entry.detail.search.orEmpty()) }
}

/** One cell of one row, one row, one column in many rows, or many rows. */
private fun updateSentence(entry: TableHistoryEntry, names: TableHistoryNames): TableHistorySentence {
    val actor = mapOf("actor" to names.actor)
    val cells = entry.detail.cells.orEmpty()
    val columns = cells.map { it.columnId }.distinct()
    fun columnName(id: String) = names.column(id)?.name ?: names.aColumn
    val row = cells.map { it.rowId }.distinct().singleOrNull()?.takeIf { entry.rowCount == 1 }
    if (row != null) {
        val values = actor + ("row" to (names.rowName(row) ?: names.aRow))
        val cell = cells.singleOrNull() ?: return TableHistorySentence("rowChange", values, rowId = row)
        val column = names.column(cell.columnId)
        return TableHistorySentence(
            "cellChange",
            values + mapOf(
                "column" to columnName(cell.columnId),
                "before" to names.cellText(column, cell.before),
                "after" to names.cellText(column, cell.after),
            ),
            rowId = row,
        )
    }
    val only = columns.singleOrNull()
    return if (only != null) {
        TableHistorySentence(
            "columnInRows", actor + ("column" to columnName(only)), count = entry.rowCount, showRows = rowsOf(entry),
        )
    } else {
        TableHistorySentence("rowsChange", actor, count = entry.rowCount, showRows = rowsOf(entry))
    }
}

private fun rowsSentence(entry: TableHistoryEntry, names: TableHistoryNames): TableHistorySentence {
    val actor = mapOf("actor" to names.actor)
    val count = entry.rowCount
    return when (entry.kind) {
        TableChangeKind.ROWS_UPDATE -> updateSentence(entry, names)
        TableChangeKind.ROWS_INSERT -> {
            val row = entry.detail.rowIds?.firstOrNull()?.takeIf { count == 1 }
            if (row != null) {
                TableHistorySentence("rowAdd", actor + ("row" to (names.rowName(row) ?: names.aRow)), rowId = row)
            } else {
                TableHistorySentence("rowsInsert", actor, count = count, showRows = rowsOf(entry))
            }
        }
        TableChangeKind.ROWS_RESTORE ->
            TableHistorySentence("rowsRestore", actor, count = count, showRows = rowsOf(entry))
        TableChangeKind.IMPORT -> TableHistorySentence("import", actor, count = count)
        else -> TableHistorySentence(
            "rowsDelete", actor, count = count,
            restore = entry.detail.rowIds?.takeIf { entry.restorable && it.isNotEmpty() }
                ?.let { TableHistoryRestore.Rows(it) },
        )
    }
}

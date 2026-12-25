package works.nessie.chat

/** What can be done to the rows and columns of a table. */
enum class DocsTableChange { AddRow, AddColumn, RemoveRow, RemoveColumn }

/** The table a line stands in, with the row and cell of the line. */
data class DocsCellPlace(val table: List<Int>, val row: Int, val column: Int)

/** Cells that span rows or columns leave the shape to the web editor, so such a table answers null. */
fun List<DocsBlock>.docsCell(path: List<Int>): DocsCellPlace? {
    var length = path.size - 3
    while (length > 0) {
        val table = path.take(length)
        val block = docsBlock(table) as? DocsBlock.Table
        if (block != null) {
            val spans = block.rows.any { row -> row.any { it.colspan != 1 || it.rowspan != 1 } }
            return if (spans) null else DocsCellPlace(table, path[length], path[length + 1])
        }
        length--
    }
    return null
}

/** Changes the table the line is in. Says where to carry on typing. */
fun MutableList<DocsBlock>.docsTable(path: List<Int>, change: DocsTableChange): List<Int> {
    val place = docsCell(path) ?: return path
    fun empty(header: Boolean) = DocsTableCell(listOf(DocsBlock.Paragraph(emptyList())), header)
    docsSiblings<Unit>(place.table) { blocks, index ->
        val table = blocks[index] as? DocsBlock.Table
        if (table != null && place.row in table.rows.indices) {
            val rows = table.rows.map { it.toMutableList() }.toMutableList()
            when (change) {
                DocsTableChange.AddRow ->
                    rows.add(place.row + 1, rows[place.row].map { empty(false) }.toMutableList())
                DocsTableChange.AddColumn -> for (row in rows) {
                    val header = row.getOrNull(place.column)?.header == true
                    row.add(minOf(place.column + 1, row.size), empty(header))
                }
                DocsTableChange.RemoveRow -> rows.removeAt(place.row)
                DocsTableChange.RemoveColumn -> for (row in rows) {
                    if (place.column in row.indices) row.removeAt(place.column)
                }
            }
            blocks[index] = DocsBlock.Table(rows)
        }
    }
    docsPrune()
    return when (change) {
        DocsTableChange.AddRow -> place.table + (place.row + 1) + place.column + 0
        DocsTableChange.AddColumn -> place.table + place.row + (place.column + 1) + 0
        else -> place.table
    }
}

package works.nessie.chat

import java.util.Locale

// What a row's editors hold, as text, and the value each text is (`parseCellInput` and `editText`
// on the web). The server judges the form of an email, a link or a phone number.

/** A typed text read back as a value, or the refusal code that says why it is not one. */
internal sealed class TableCellInput {
    data class Value(val cell: TableCell) : TableCellInput()
    data class Refused(val code: String) : TableCellInput()
}

/** A refresh can make a write unnecessary, but the edit still names the version it started on. */
internal fun tableEditBase(original: TableRow, latest: TableRow, key: String, value: TableCell): TableRow? =
    original.takeIf {
        it.id == latest.id && value != (it.values[key] ?: TableCell.Empty) &&
            value != (latest.values[key] ?: TableCell.Empty)
    }

/** The text an editor starts with: what is stored, in the reader's own decimal mark. */
internal fun tableEditText(style: TableColumnStyle, cell: TableCell, locale: Locale): String = when (cell) {
    is TableCell.Empty -> ""
    is TableCell.Flag -> if (cell.value) "true" else "false"
    is TableCell.Figure -> tableCellText(cell)
    is TableCell.Text ->
        if (style.type == TableColumnType.DECIMAL) cell.value.replace('.', TableFormats.separators(locale).first)
        else cell.value
}

/** The value a typed text is for a column. Blank is an empty cell. */
internal fun tableCellInput(style: TableColumnStyle, text: String, locale: Locale): TableCellInput {
    val trimmed = text.trim()
    if (trimmed.isEmpty()) return TableCellInput.Value(TableCell.Empty)
    val invalid = TableCellInput.Refused("invalid_value")
    return when (style.type) {
        TableColumnType.TEXT, TableColumnType.MULTILINE -> TableCellInput.Value(TableCell.Text(text))
        TableColumnType.BOOLEAN -> TableCellInput.Value(TableCell.Flag(trimmed == "true"))
        TableColumnType.DECIMAL -> tableNormaliseFigure(tableStripUnit(trimmed, style.unit), locale)
            ?.let { TableCellInput.Value(TableCell.Text(it)) } ?: invalid
        TableColumnType.INTEGER -> tableNormaliseFigure(tableStripUnit(trimmed, style.unit), locale)
            ?.toLongOrNull()?.let { TableCellInput.Value(TableCell.Figure(it.toDouble())) } ?: invalid
        else -> TableCellInput.Value(TableCell.Text(trimmed))
    }
}

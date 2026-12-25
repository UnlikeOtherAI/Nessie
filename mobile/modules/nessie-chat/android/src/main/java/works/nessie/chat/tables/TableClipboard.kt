package works.nessie.chat

import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

// Copy and paste of one cell and of a block of cells, in the tab-separated form spreadsheets put on
// the clipboard (`paste.ts` and the reading half of `cell-format.ts` on the web).
// The same rules live in ios/Tables/TableClipboard.swift.

/** A clipboard's text as rows of cells. Cells are split by tabs and rows by line breaks; a cell in
 * double quotes may hold tabs, line breaks and `""` for a quote, as a spreadsheet writes it. The
 * last line break is not a row. */
internal fun tableClipboardBlock(text: String): List<List<String>> {
    val rows = mutableListOf<List<String>>()
    var row = mutableListOf<String>()
    val cell = StringBuilder()
    var quoted = false
    var starting = true
    var index = 0
    fun endCell() {
        row.add(cell.toString())
        cell.setLength(0)
        starting = true
    }
    fun endRow() {
        endCell()
        rows.add(row)
        row = mutableListOf()
    }
    while (index < text.length) {
        val mark = text[index]
        val next = text.getOrNull(index + 1)
        when {
            quoted && mark == '"' && next == '"' -> {
                cell.append(mark)
                index += 1
            }
            quoted && mark == '"' -> quoted = false
            quoted -> cell.append(mark)
            mark == '"' && starting -> {
                quoted = true
                starting = false
            }
            mark == '\t' -> endCell()
            mark == '\n' || (mark == '\r' && next != '\n') -> endRow()
            mark != '\r' -> {
                cell.append(mark)
                starting = false
            }
        }
        index += 1
    }
    if (cell.isNotEmpty() || row.isNotEmpty()) endRow()
    return rows
}

/** A block of cells' text for the clipboard, the way a spreadsheet reads it back. */
internal fun tableClipboardText(block: List<List<String>>): String = block.joinToString("\n") { row ->
    row.joinToString("\t") { cell ->
        if (cell.any { it in "\t\n\r\"" }) "\"" + cell.replace("\"", "\"\"") + "\"" else cell
    }
}

/** A cell's text on the clipboard: what pastes back into the same column unchanged, here or in a
 * spreadsheet. Dates go as `YYYY-MM-DD`, a choice by its label, Yes/No in the reader's words. */
internal fun tableCopyText(style: TableColumnStyle, value: TableCell, words: TableYesNo): String = when {
    value == TableCell.Empty -> ""
    style.type == TableColumnType.BOOLEAN -> if (value.isOn == true) words.yes else words.noWord
    style.type == TableColumnType.CHOICE -> tableChoiceLabel(style, tableCellText(value))
    else -> tableCellText(value)
}

/** What a person pasted, as a value of the column's type. Figures and text are read as they are when
 * they are typed; a day, a time, a choice and Yes or No are read from the way people write them. */
internal fun tablePastedInput(
    style: TableColumnStyle, text: String, locale: Locale, words: TableYesNo,
): TableCellInput {
    val trimmed = text.trim()
    if (trimmed.isEmpty()) return TableCellInput.Value(TableCell.Empty)
    fun read(value: TableCell?, refusal: String = "invalid_value") =
        value?.let { TableCellInput.Value(it) } ?: TableCellInput.Refused(refusal)
    val word = trimmed.lowercase(locale)
    return when (style.type) {
        TableColumnType.BOOLEAN -> read(
            when (word) {
                words.yes.lowercase(locale), "true", "yes", "1" -> TableCell.Flag(true)
                words.noWord.lowercase(locale), "false", "no", "0" -> TableCell.Flag(false)
                else -> null
            },
        )
        TableColumnType.DATE -> read(tableWrittenDay(trimmed, locale)?.let(TableCell::Text))
        TableColumnType.INSTANT -> read(tableWrittenInstant(trimmed, locale)?.let(TableCell::Text))
        TableColumnType.CHOICE -> read(
            style.choices.firstOrNull { it.code == trimmed || it.label.lowercase(locale) == word }
                ?.let { TableCell.Text(it.code) },
            "unknown_choice",
        )
        else -> tableCellInput(style, text, locale)
    }
}

private val wireDay = Regex("""\d{4}-\d{1,2}-\d{1,2}""")
private val writtenClock = Regex("""[\sT,]+(\d{1,2}):(\d{2})(:\d{2}(\.\d+)?)?$""")
private val writtenFigures = Regex("""[0-9]+""")

/** `2026-11-17`, or the reader's own way of writing a day ("17/11/2026", "11/17/2026", "17.11.2026"). */
internal fun tableWrittenDay(text: String, locale: Locale): String? {
    val parts = writtenFigures.findAll(text).map { it.value.toIntOrNull() ?: -1 }.toList()
    val order = if (wireDay.matches(text)) "yMd" else tableDayOrder(locale)
    if (parts.size != 3 || order.length != 3) return null
    val year = parts[order.indexOf('y')].let { if (it in 0..99) it + 2_000 else it }
    val month = parts[order.indexOf('M')]
    val day = parts[order.indexOf('d')]
    val written = String.format(Locale.ROOT, "%04d-%02d-%02d", year, month, day)
    return written.takeIf { tableCalendarDay(it) != null }
}

/** The order day, month and year are written in the reader's language, as `y`, `M` and `d`. */
private fun tableDayOrder(locale: Locale): String {
    val pattern = (DateFormat.getDateInstance(DateFormat.SHORT, locale) as? SimpleDateFormat)?.toPattern().orEmpty()
    return pattern.map { if (it == 'L') 'M' else it }.filter { it in "yMd" }.distinct().joinToString("")
}

/** A written date and time as a UTC instant; a bare day is midnight where the reader is. */
internal fun tableWrittenInstant(text: String, locale: Locale, zone: TimeZone = TimeZone.getDefault()): String? {
    parseTime(text)?.let { return tableInstantString(it) }
    val clock = writtenClock.find(text)
    val hour = clock?.groupValues?.get(1)?.toInt() ?: 0
    val minute = clock?.groupValues?.get(2)?.toInt() ?: 0
    if (hour > 23 || minute > 59) return null
    val written = tableWrittenDay(text.take(clock?.range?.first ?: text.length).trim(), locale) ?: return null
    val (year, month, day) = written.split("-").map { it.toInt() }
    val calendar = Calendar.getInstance(zone, Locale.ROOT)
    calendar.clear()
    calendar.set(year, month - 1, day, hour, minute)
    return tableInstantString(calendar.time)
}

/** Where a pasted block lands: from the selected cell, rightwards and down. */
internal data class TablePastePlan(
    /** One update per row the block lands on. */
    val updates: List<Update> = emptyList(),
    /** The values of the rows to add below the last one. */
    val inserts: List<Map<String, TableCell>> = emptyList(),
    /** Cells whose text does not fit its column, left as they were. */
    val skipped: Int = 0,
    /** Lines the table has no room for. */
    val leftOut: Int = 0,
) {
    data class Update(val row: TableRow, val values: Map<String, TableCell>)
}

/** The cells a block is pasted over: the first one, counted from 0, and how many are selected. */
internal data class TablePasteTarget(
    val top: Int,
    val left: Int,
    val rows: Int = 1,
    val columns: Int = 1,
    /** How many more rows the table takes. */
    val room: Int = 0,
)

/** Plans a paste. A block of one cell pasted over a selected block fills every selected cell with it.
 * Lines past the last row become new rows, while there is room; the web leaves those out. A line with
 * nothing to keep in it adds no row. */
internal fun tablePastePlan(
    block: List<List<String>>, target: TablePasteTarget, rows: List<TableRow>, columns: List<TableColumn>,
    read: (TableColumnStyle, String) -> TableCellInput,
): TablePastePlan {
    val updates = mutableListOf<TablePastePlan.Update>()
    val inserts = mutableListOf<Map<String, TableCell>>()
    var skipped = 0
    var leftOut = 0
    val only = block.singleOrNull()?.singleOrNull()?.takeIf { target.rows > 1 || target.columns > 1 }
    val lines = if (only == null) block else List(target.rows) { List(target.columns) { only } }
    for ((down, line) in lines.withIndex()) {
        val row = rows.getOrNull(target.top + down)
        if (row == null && inserts.size >= target.room) {
            leftOut = lines.size - down
            break
        }
        val values = LinkedHashMap<String, TableCell>()
        line.forEachIndexed { across, text ->
            val column = columns.getOrNull(target.left + across) ?: return@forEachIndexed
            when (val input = read(column.style, text)) {
                is TableCellInput.Value -> values[column.key] = input.cell
                is TableCellInput.Refused -> skipped += 1
            }
        }
        if (row == null) {
            val kept = values.filterValues { it != TableCell.Empty }
            if (kept.isNotEmpty()) inserts += kept
        } else if (values.isNotEmpty()) {
            updates += TablePastePlan.Update(row, values)
        }
    }
    return TablePastePlan(updates, inserts, skipped, leftOut)
}

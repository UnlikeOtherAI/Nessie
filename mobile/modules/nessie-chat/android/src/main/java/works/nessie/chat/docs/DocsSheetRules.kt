package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieSheetRange

/** One block of cells as they are read: the hundred rows and twenty-six columns at a place. */
internal data class DocsSheetBlock(val down: Int, val across: Int) {
    val range: NessieSheetRange
        get() {
            val rows = DocsSheetRules.BLOCK_ROWS
            val columns = DocsSheetRules.BLOCK_COLUMNS
            return NessieSheetRange(
                down * rows + 1, across * columns + 1, minOf(DocsSheetRules.LAST_ROW, (down + 1) * rows),
                minOf(DocsSheetRules.LAST_COLUMN, (across + 1) * columns),
            )
        }
}

/**
 * What a spreadsheet's grid needs worked out before anything is drawn or sent: which blocks to read, how a
 * selection is written for the server, and text that goes to and from the clipboard.
 * Nothing here reads the network. The same rules live in ios/Docs/DocsSheetRules.swift.
 */
internal object DocsSheetRules {
    const val LAST_ROW = 1_048_576
    const val LAST_COLUMN = 16_384

    /** Cells are read a block at a time, well inside the server's limit for one read. */
    const val BLOCK_ROWS = 100
    const val BLOCK_COLUMNS = 26

    /** The most cells one read or one write may hold. */
    const val CELL_LIMIT = 10_000
    private const val MOST_DECIMALS = 15

    /**
     * How many rows, or columns, the grid offers: everything in use and some room after it. It only grows, so
     * the sheet never jumps while a person is at its end.
     */
    fun offered(used: Int, shown: Int, before: Int, block: Int, most: Int): Int =
        minOf(most, maxOf(before, block, maxOf(used + block / 2, shown + block / 2)))

    /** The blocks that cover what is on the screen. */
    fun blocks(ranges: List<NessieSheetRange>): Set<DocsSheetBlock> = buildSet {
        for (range in ranges) {
            for (down in (range.top - 1) / BLOCK_ROWS..(range.bottom - 1) / BLOCK_ROWS) {
                for (across in (range.left - 1) / BLOCK_COLUMNS..(range.right - 1) / BLOCK_COLUMNS) {
                    add(DocsSheetBlock(down, across))
                }
            }
        }
    }

    /** A selection as the server takes it. A whole column runs to the sheet's last row, not the last one shown. */
    fun wire(range: NessieSheetRange, rows: Int, columns: Int) = NessieSheetRange(
        range.top, range.left,
        if (range.top == 1 && range.bottom >= rows) LAST_ROW else range.bottom,
        if (range.left == 1 && range.right >= columns) LAST_COLUMN else range.right,
    )

    /** The part of a selection that can hold anything, for what has to go through it cell by cell. */
    fun used(range: NessieSheetRange, rows: Int, columns: Int) = NessieSheetRange(
        range.top, range.left, maxOf(range.top, minOf(range.bottom, maxOf(1, rows))),
        maxOf(range.left, minOf(range.right, maxOf(1, columns))),
    )

    /**
     * What a copy takes. Empty cells a person selected are part of it, since pasting them empties what is there;
     * a whole row or column ends where the sheet does.
     */
    fun copied(range: NessieSheetRange, rows: Int, columns: Int, usedRows: Int, usedColumns: Int): NessieSheetRange {
        val whole = wire(range, rows, columns)
        val inUse = used(range, usedRows, usedColumns)
        return NessieSheetRange(
            range.top, range.left,
            if (whole.bottom == LAST_ROW) inUse.bottom else range.bottom,
            if (whole.right == LAST_COLUMN) inUse.right else range.right,
        )
    }

    fun json(range: NessieSheetRange): JSONObject =
        JSONObject().put("r0", range.top).put("c0", range.left).put("r1", range.bottom).put("c1", range.right)

    /**
     * Rows and cells out of tab separated text, as every spreadsheet writes it. A cell in quotes may hold tabs,
     * line breaks and doubled quotes.
     */
    fun table(text: String): List<List<String>> {
        val rows = mutableListOf<List<String>>()
        var row = mutableListOf<String>()
        val cell = StringBuilder()
        var quoted = false
        val letters = text.replace("\r\n", "\n").replace('\r', '\n')
        fun endCell() {
            row.add(cell.toString())
            cell.setLength(0)
        }
        var place = 0
        while (place < letters.length) {
            val letter = letters[place]
            place += 1
            when {
                quoted && letter != '"' -> cell.append(letter)
                quoted && letters.getOrNull(place) == '"' -> {
                    cell.append(letter)
                    place += 1
                }
                quoted -> quoted = false
                letter == '"' && cell.isEmpty() -> quoted = true
                letter == '\t' -> endCell()
                letter == '\n' -> {
                    endCell()
                    rows.add(row)
                    row = mutableListOf()
                }
                else -> cell.append(letter)
            }
        }
        if (cell.isNotEmpty() || row.isNotEmpty()) {
            endCell()
            rows.add(row)
        }
        val width = rows.maxOfOrNull { it.size } ?: 0
        return rows.map { it + List(width - it.size) { "" } }
    }

    fun text(table: List<List<String>>): String = table.joinToString("\n") { row ->
        row.joinToString("\t") { cell ->
            if (cell.none { it == '\t' || it == '\n' || it == '"' }) cell
            else "\"" + cell.replace("\"", "\"\"") + "\""
        }
    }

    /**
     * Whether a tap on a cell belongs in the formula being written: right after its sign, an operator, an open
     * bracket or a separator.
     */
    fun takesReference(draft: String): Boolean {
        val last = draft.lastOrNull { it != ' ' }
        if (!draft.startsWith("=") || last == null) return false
        // An odd number of quotes means the person is inside a text.
        return last in "=(,;+-*/^&<>:" && draft.count { it == '"' } % 2 == 0
    }

    /** The formats a person can choose by name, in the order the list shows them. */
    val formats: List<Pair<String, String>> = listOf(
        "general" to "general", "number" to "#,##0.00", "integer" to "#,##0", "percent" to "0.00%",
        "euro" to "#,##0.00\\ \"€\"", "dollar" to "\"$\"#,##0.00", "pound" to "\"£\"#,##0.00",
        "koruna" to "#,##0.00\\ \"Kč\"", "scientific" to "0.00E+00", "date" to "dd/mm/yyyy",
        "isoDate" to "yyyy-mm-dd", "time" to "hh:mm:ss", "text" to "@",
    )

    /** The same format with one more or one fewer decimal place; null when it has no digits to change. */
    fun decimals(code: String, step: Int): String? {
        val source = if (code.isEmpty() || code.equals("general", ignoreCase = true)) "0" else code
        var quoted = false
        var last = -1
        var point = -1
        for ((place, letter) in source.withIndex()) {
            if (letter == '"') quoted = !quoted
            if (quoted) continue
            // Only the first section, which is the one for ordinary numbers, says how many places there are.
            if (letter == ';') break
            if (letter == '.' && point < 0 && last >= 0) point = place
            val follows = point < 0 || last == place - 1 || point == place - 1
            if ((letter == '0' || letter == '#') && follows) last = place
        }
        if (last < 0) return null
        val places = if (point < 0) 0 else maxOf(0, last - point)
        if (step > 0) {
            if (places >= MOST_DECIMALS) return null
            val at = maxOf(last, point) + 1
            return source.substring(0, at) + (if (point < 0) ".0" else "0") + source.substring(at)
        }
        if (places == 0) return null
        return if (places == 1) source.removeRange(point, last + 1) else source.removeRange(last, last + 1)
    }

    /** The words for a refusal, by the server's code. Its own sentence is English and is never shown. */
    fun refusal(code: String, status: Int?): String = when (code) {
        "SPREADSHEET_STRUCTURAL_CONFLICT", "SPREADSHEET_CATCHUP_EXPIRED" -> "refused.moved"
        "SPREADSHEET_SHEET_NAME_TAKEN" -> "refused.nameTaken"
        "SPREADSHEET_LAST_SHEET" -> "refused.lastSheet"
        "SPREADSHEET_NUMBER_FORMAT_REFUSED" -> "refused.numberFormat"
        "SPREADSHEET_NOTHING_TO_UNDO" -> "refused.nothingToUndo"
        "SPREADSHEET_UNDO_BLOCKED" -> "refused.undoBlocked"
        "SPREADSHEET_ENGINE_MISMATCH" -> "refused.engine"
        "SPREADSHEET_TOO_LARGE" -> "refused.tooLarge"
        else -> if (status in setOf(401, 403, 404, 410)) "refused.access" else "refused.other"
    }
}

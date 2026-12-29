package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessiePagingState
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange
import works.nessie.ui.NessieToast

/** What a table's grid holds between reads: the rows with this device's changes over them, which cells
 * are selected, the one being edited, and what copy and paste do (`useGridController.ts` on the web).
 * A cell closes at once and its save goes out behind it; a value the server refuses goes back to what
 * it was and opens that cell again with the reason. The same screen lives in ios/Tables/TableGridModel.swift. */
internal class TableGridModel(
    private val session: PageSession, private val page: TablePageModel,
    /** Reading ends with the screen. What is on its way to the server does not. */
    private val scope: CoroutineScope,
    private val say: (NessieToast) -> Unit,
) {
    /** The cell being edited. It is known by its row and column, so rows that move under it do not matter. */
    data class Editing(
        val row: TableRow,
        /** Where the row stood, for when it leaves the list while it is being edited. */
        val index: Int,
        val column: TableColumn,
        val text: String,
        val error: String?,
    ) {
        /** The keyboard is up for this one. */
        val isTyping: Boolean get() = !column.style.type.isTime && column.style.type != TableColumnType.CHOICE
    }

    var rows by mutableStateOf<List<TableRow>>(emptyList())
        private set
    var selection by mutableStateOf<NessieSheetRange?>(null)
        private set
    var editing by mutableStateOf<Editing?>(null)
        private set
    var overlay by mutableStateOf(TableCellOverlay())
        private set

    private var loaded: List<TableRow> = emptyList()
    private var previousColumns: List<TableColumn> = emptyList()

    /** Rows made here that no read has brought yet. */
    private var added: List<TableRow> = emptyList()
    private var changes = 0

    /** The last row on the screen, counted from 1. */
    private var deepest = 0
    private val writes = TableRowWrites(session, page.tableId) { page.refresh() }

    val canEdit: Boolean get() = page.detail?.let { it.access.canEdit && it.table.deletedAt == null } == true
    private val columns: List<TableColumn> get() = page.shownColumns
    private val tableKey: String? get() = page.detail?.table?.key

    // The rows

    /** The rows were read: they take over from the changes and the added rows they carry. */
    fun read(next: List<TableRow>) {
        loaded = next
        overlay = overlay.pruned(next)
        if (added.isNotEmpty()) {
            val known = next.map { it.id }.toSet()
            added = added.filter { it.id !in known }
        }
        compose()
        loadAhead()
    }

    /** Other rows are asked for: what was selected or added under the old question goes with it. */
    fun startOver() {
        if (!commit(moving = false)) cancel()
        added = emptyList()
        selection = null
        compose()
    }

    /** Rows deleted here go at once. */
    fun forget(ids: List<String>) {
        added = added.filter { it.id !in ids }
        compose()
    }

    private fun compose() {
        val before = rows
        var next = overlay.appliedTo(TableGridShape.rows(loaded, added))
        // The row being edited stays until its editor closes, whatever became of it meanwhile.
        val open = editing
        if (open != null && next.none { it.id == open.row.id }) {
            val index = minOf(open.index, next.size)
            next = next.take(index) + open.row + next.drop(index)
        }
        rows = next
        follow(before)
    }

    /** Follow an intact block. A missing row or column must never hand Delete or Paste to a neighbour. */
    private fun follow(before: List<TableRow>) {
        val oldColumns = previousColumns
        previousColumns = columns
        val range = selection ?: return
        val top = TableGridShape.spanStart(range.top, range.bottom, before, rows) { it.id }
        val left = TableGridShape.spanStart(range.left, range.right, oldColumns, previousColumns) { it.id }
        if (top == null || left == null) {
            selection = null
            return
        }
        val next = NessieSheetRange(top, left, top + range.bottom - range.top, left + range.right - range.left)
        if (next != range) selection = next
    }

    /** The grid shows these cells: the next page is read before its rows are needed. */
    fun show(ranges: List<NessieSheetRange>) {
        deepest = ranges.maxOfOrNull { it.bottom } ?: 0
        loadAhead()
    }

    private fun loadAhead() {
        if (page.paging != NessiePagingState.More || page.rowsLoading) return
        if (deepest + TableGridShape.AHEAD >= rows.size) scope.launch { page.more() }
    }

    // Selecting and editing

    fun at(cell: NessieSheetCell): Pair<TableRow, TableColumn>? {
        val row = rows.getOrNull(cell.row - 1) ?: return null
        val column = columns.getOrNull(cell.column - 1) ?: return null
        return row to column
    }

    /** Where the link or the email address in a cell leads. */
    fun linkAt(cell: NessieSheetCell): String? {
        val (row, column) = at(cell) ?: return null
        return TableGridShape.address(column.style.type, row.values[column.key] ?: TableCell.Empty)
    }

    /** Leaving a cell saves it. One that cannot be saved stays open, and the selection with it. */
    fun select(range: NessieSheetRange) {
        if (commit(moving = false)) selection = range
    }

    fun edit(cell: NessieSheetCell) {
        if (!canEdit || editing != null) return
        val (row, column) = at(cell) ?: return
        val value = row.values[column.key] ?: TableCell.Empty
        if (column.style.type == TableColumnType.BOOLEAN) {
            save(row, column, TableCell.Flag(value.isOn != true), typed = null)
        } else {
            open(row, column, tableEditText(column.style, value, session.copy.locale), error = null)
        }
    }

    private fun open(row: TableRow, column: TableColumn, text: String, error: String?) {
        val index = rows.indexOfFirst { it.id == row.id }
        val place = columns.indexOfFirst { it.id == column.id }
        if (index < 0 || place < 0) return
        editing = Editing(row, index, column, text, error)
        selection = NessieSheetRange(NessieSheetCell(index + 1, place + 1))
    }

    /** The cell the editor lies over, wherever its row and column are now. */
    val editedCell: NessieSheetCell?
        get() {
            val open = editing ?: return null
            val row = rows.indexOfFirst { it.id == open.row.id }
            val column = columns.indexOfFirst { it.id == open.column.id }
            return if (row < 0 || column < 0) null else NessieSheetCell(row + 1, column + 1)
        }

    fun type(text: String) {
        editing = editing?.copy(text = text, error = null)
    }

    fun cancel() {
        if (editing == null) return
        editing = null
        compose()
    }

    /** Saves the open editor. False when it stays open, with the reason under it. Return goes one cell down. */
    fun commit(moving: Boolean): Boolean {
        val open = editing ?: return true
        val cell = editedCell
        val value = when (val input = tableCellInput(open.column.style, open.text, session.copy.locale)) {
            is TableCellInput.Refused -> {
                editing = open.copy(error = session.tablesValueRefusal(input.code, open.column.style))
                return false
            }
            is TableCellInput.Value -> input.cell
        }
        val row = rows.firstOrNull { it.id == open.row.id } ?: open.row
        editing = null
        val base = tableEditBase(open.row, row, open.column.key, value)
        if (base == null) compose() else save(base, open.column, value, typed = open.text)
        if (moving && cell != null && cell.row < rows.size) {
            selection = NessieSheetRange(NessieSheetCell(cell.row + 1, cell.column))
        }
        return true
    }

    // Saving

    /** Draws a cell's new value now and saves it behind. `typed` is what its editor held, to open it
     * again with; a box that was ticked has no editor. */
    private fun save(row: TableRow, column: TableColumn, value: TableCell, typed: String?) {
        val table = tableKey ?: return
        val change = ++changes
        overlay = overlay.put(row.id, column.key, value, change)
        compose()
        writes.inTurn {
            when (val answer = writes.change(row, column, value, table)) {
                is TableRowWrites.Answer.Saved -> {
                    overlay = overlay.saved(row.id, column.key, change, answer.version)
                    compose()
                }
                is TableRowWrites.Answer.Theirs -> {
                    overlay = overlay.yieldTo(answer.row, column.key, change)
                    compose()
                    tell(answer.actor) { save(answer.row, column, value, typed) }
                }
                is TableRowWrites.Answer.Refused -> {
                    overlay = overlay.drop(row.id, column.key, change)
                    compose()
                    reopen(row, column, typed, answer.sentence)
                }
            }
        }
    }

    private fun tell(actor: TableActor?, useMine: () -> Unit) {
        val sentence = actor?.let { session.tables("query.conflict.named", "name" to session.tablesActorName(it)) }
            ?: session.tables("conflict.title")
        say(NessieToast(sentence, actionTitle = session.tables("conflict.useMine"), onAction = useMine))
    }

    /** A refused value: its cell opens again with what was typed and why, unless another one is being edited. */
    private fun reopen(row: TableRow, column: TableColumn, typed: String?, sentence: String) {
        val isShown = rows.any { it.id == row.id } && columns.any { it.id == column.id }
        if (typed == null || editing != null || !isShown) say(NessieToast(sentence))
        else open(row, column, typed, sentence)
    }

    /** A new empty row at the end; the first cell opens to be filled in. */
    fun addRow() {
        val table = tableKey ?: return
        if (!commit(moving = false)) return
        writes.inTurn {
            val answer = writes.add(listOf(emptyMap()), table)
            val row = answer.made.firstOrNull()
            if (row == null) {
                say(NessieToast(answer.failure ?: session.tables("save.noAnswer")))
                return@inTurn
            }
            added = added + row
            compose()
            if (editing != null) return@inTurn
            val first = NessieSheetCell(rows.size, 1)
            selection = NessieSheetRange(first)
            if (columns.firstOrNull()?.style?.type != TableColumnType.BOOLEAN) edit(first)
        }
    }

    // The clipboard

    /** The selected cells as text, the way a spreadsheet reads them. */
    fun copied(): String {
        val range = selection ?: return ""
        val words = session.tablesYesNo
        return tableClipboardText(
            (range.top..range.bottom).map { row ->
                (range.left..range.right).map { column ->
                    at(NessieSheetCell(row, column))?.let { (held, shown) ->
                        tableCopyText(shown.style, held.values[shown.key] ?: TableCell.Empty, words)
                    }.orEmpty()
                }
            },
        )
    }

    /** Empties every selected cell, in one write. */
    fun clear() {
        val range = selection ?: return
        if (canEdit && editing == null) lay(listOf(listOf("")), range, room = 0)
    }

    /** Pastes a block from the first selected cell on. Rows that are not read yet are read first, so what
     * lands on them changes them; only past the last one are rows added. */
    fun paste(text: String) {
        val block = tableClipboardBlock(text)
        val range = selection ?: return
        val (row, column) = at(range.first) ?: return
        if (!canEdit || editing != null || block.isEmpty()) return
        scope.launch {
            if (!readTo(row.id, block.size)) return@launch
            val detail = page.detail ?: return@launch
            val active = selection ?: return@launch
            val (currentRow, currentColumn) = at(active.first) ?: return@launch
            if (!canEdit || editing != null || currentRow.id != row.id || currentColumn.id != column.id ||
                active.bottom - active.top != range.bottom - range.top ||
                active.right - active.left != range.right - range.left
            ) return@launch
            val room = (detail.limits.maxRows - detail.table.rowCount).coerceIn(0L, Int.MAX_VALUE.toLong())
            lay(block, active, room.toInt())
        }
    }

    /** Reads on until there are this many rows from the named one, or no more to read. */
    private suspend fun readTo(rowId: String, count: Int): Boolean {
        while (page.hasMore) {
            val index = rows.indexOfFirst { it.id == rowId }
            if (index < 0) return false
            if (index + count <= rows.size) return true
            when {
                page.rowsLoading || page.paging == NessiePagingState.Loading -> delay(100)
                page.paging == NessiePagingState.More -> {
                    page.more()
                    read(page.rows)
                }
                else -> {
                    say(NessieToast(session.tables("refusals.generic")))
                    return false
                }
            }
        }
        return true
    }

    /** Puts a block over the cells and saves it, telling once how many values did not fit. */
    private fun lay(block: List<List<String>>, range: NessieSheetRange, room: Int) {
        val table = tableKey ?: return
        val words = session.tablesYesNo
        val target = TablePasteTarget(
            range.top - 1, range.left - 1, range.bottom - range.top + 1, range.right - range.left + 1, room,
        )
        val plan = tablePastePlan(block, target, rows, columns) { style, text ->
            tablePastedInput(style, text, session.copy.locale, words)
        }
        val change = ++changes
        overlay = plan.updates.fold(overlay) { held, update ->
            update.values.entries.fold(held) { next, (key, value) -> next.put(update.row.id, key, value, change) }
        }
        compose()
        mark(block, range.first)
        writes.inTurn {
            val changed = writes.change(plan.updates, table)
            overlay = plan.updates.fold(overlay) { held, update ->
                val version = changed.accepted[update.row.id]
                update.values.keys.fold(held) { next, key ->
                    if (version == null) next.drop(update.row.id, key, change)
                    else next.saved(update.row.id, key, change, version)
                }
            }
            val made = if (changed.failure == null) writes.add(plan.inserts, table) else TableRowWrites.BlockAnswer()
            added = added + made.made
            compose()
            mark(block, range.first)
            report(
                changed.failure ?: made.failure, left = plan.skipped + changed.refused + made.refused,
                isFull = plan.leftOut > 0,
            )
        }
    }

    /** Selects what a block landed on, unless the person has gone on to something else. */
    private fun mark(block: List<List<String>>, first: NessieSheetCell) {
        val width = block.maxOf { it.size }
        if (editing != null || selection?.first != first || (block.size == 1 && width == 1)) return
        selection = NessieSheetRange(
            first.row, first.column, minOf(first.row + block.size - 1, rows.size),
            minOf(first.column + width - 1, columns.size),
        )
    }

    private fun report(failure: String?, left: Int, isFull: Boolean) {
        val limit = page.detail?.limits?.maxRows
        when {
            failure != null -> say(NessieToast(failure))
            isFull && limit != null ->
                say(NessieToast(session.tables("states.full", "formatted" to session.tableCount(limit.toInt()))))
            left > 0 -> say(
                NessieToast(session.tablesCount("paste.skipped", left, "formatted" to session.tableCount(left))),
            )
        }
    }
}

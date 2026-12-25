package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException

/** What a refused column save left to say. */
internal sealed class TableColumnHeld {
    /** Values a type change would empty. */
    data class Convert(val conversion: TableColumnConversion) : TableColumnHeld()

    /** Can't be empty or No duplicates cannot go on yet. */
    data class OnSwitch(val sentence: String, val rowIds: List<String>) : TableColumnHeld()
    data class Other(val sentence: String) : TableColumnHeld()
}

/** What a type change would empty. */
internal data class TableColumnConversion(val count: Int, val examples: List<TableCell>, val rowIds: List<String>)

/** The fields sheet: the list of columns, or one column being added or edited. */
internal sealed class TableFieldsMode {
    object Columns : TableFieldsMode()
    object Add : TableFieldsMode()
    data class Edit(val column: TableColumn) : TableFieldsMode()
}

/** Where a new column goes, when it was asked for beside another one, and the columns there were before it. */
internal data class TableColumnBeside(val column: String, val after: Boolean, val known: List<String>)

internal class TableFieldsModel(private val session: PageSession, private val tableId: String) {
    var mode by mutableStateOf<TableFieldsMode>(TableFieldsMode.Columns)
        private set
    var draft by mutableStateOf(TableColumnDraft())
        private set
    var tried by mutableStateOf(false)
        private set
    var preview by mutableStateOf<TableTypeChangePreview?>(null)
        private set
    var held by mutableStateOf<TableColumnHeld?>(null)
        private set
    var busy by mutableStateOf(false)
        private set

    /** Opened on one column from its own name, not from the list of them: saving it is the end of it. */
    var isDirect by mutableStateOf(false)
        private set
    private var beside: TableColumnBeside? = null

    val editing: TableColumn? get() = (mode as? TableFieldsMode.Edit)?.column

    fun show(next: TableFieldsMode, beside: TableColumnBeside? = null, isDirect: Boolean = false) {
        mode = next
        this.beside = beside
        this.isDirect = isDirect
        draft = editing?.let { TableColumnDraft.of(it) } ?: TableColumnDraft()
        tried = false
        preview = null
        held = null
    }

    /** A different type, or a switch turned back off, is a different question. */
    fun change(next: TableColumnDraft) {
        if (next.type != draft.type || (draft.isRequired && !next.isRequired) || (draft.isUnique && !next.isUnique)) {
            held = null
        }
        draft = next
    }

    /** The kind a type change would store, on an existing column; null when the stored kind stays. */
    val changedKind: TableColumnKind?
        get() = editing?.let { column -> draft.type.kind.takeIf { it != column.kind } }

    /** What a type change would empty: the server's last answer, or what the preview found. */
    val converting: TableColumnConversion?
        get() {
            (held as? TableColumnHeld.Convert)?.let { return it.conversion }
            val found = preview ?: return null
            if (changedKind == null || found.unconvertible == 0) return null
            return TableColumnConversion(found.unconvertible, found.examples, found.rowIds)
        }

    /** Asks what the picked type would empty, as soon as it is picked. */
    suspend fun readPreview(rowCount: Int) {
        preview = null
        val column = editing ?: return
        val kind = changedKind ?: return
        if (rowCount == 0) return
        try {
            preview = session.tableColumnTypePreview(tableId, column.id, kind, draft.options())
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            held = TableColumnHeld.Other(session.tablesFailure(error))
        }
    }

    /** Saves the column. True when the server holds it. */
    suspend fun save(): Boolean {
        tried = true
        if (draft.problems.isNotEmpty() || busy) return false
        busy = true
        try {
            val column = editing
            if (column == null) {
                return place(session.addTableColumn(tableId, draft.definition()))
            } else {
                val update = draft.update(column, emptyUnconvertible = converting != null)
                if (update.length() > 0) session.updateTableColumn(tableId, column.id, update)
            }
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            refused(error)
            return false
        } finally {
            busy = false
        }
    }

    /** Puts a column just made beside the one it was inserted from. When only that is refused the sheet
     * goes on with the column there now is, so the draft is not sent a second time. */
    private suspend fun place(detail: TableDetail): Boolean {
        val asked = beside ?: return true
        beside = null
        val made = detail.liveColumns.firstOrNull { it.id !in asked.known } ?: return true
        val order = detail.liveColumns.map { it.id }
        val next = TableGridShape.inserted(order, made.id, beside = asked.column, after = asked.after)
        if (next == order) return true
        try {
            session.reorderTableColumns(tableId, next)
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            show(TableFieldsMode.Edit(made))
            refused(error)
            return false
        }
    }

    private fun refused(error: Exception) {
        val refusal = TableRefusalRead.of(error)
        val rowIds = refusal.rowIds.orEmpty()
        val sentence = session.tablesRefusalMessage(refusal)
        held = when (refusal.code) {
            TableRefusalCode.UNCONVERTIBLE_VALUES -> TableColumnHeld.Convert(
                TableColumnConversion(refusal.count ?: 0, refusal.examples.orEmpty(), rowIds),
            )
            TableRefusalCode.EMPTY_REQUIRED_CELLS, TableRefusalCode.REPEATED_VALUES ->
                TableColumnHeld.OnSwitch(sentence, rowIds)
            else -> TableColumnHeld.Other(sentence)
        }
    }

    /** Swaps a column with its neighbour; `by` is -1 for up and 1 for down. */
    suspend fun move(detail: TableDetail, column: TableColumn, by: Int): Boolean {
        val order = detail.liveColumns.map { it.id }.toMutableList()
        val from = order.indexOf(column.id)
        if (from < 0 || from + by !in order.indices) return false
        order[from] = order[from + by].also { order[from + by] = order[from] }
        return change { session.reorderTableColumns(tableId, order) }
    }

    /** Moves a column to where another one stands. */
    suspend fun moveOnto(detail: TableDetail, column: TableColumn, target: TableColumn): Boolean {
        val order = TableGridShape.moved(detail.liveColumns.map { it.id }, column.id, onto = target.id)
        return change { session.reorderTableColumns(tableId, order) }
    }

    /** The sentence of a refusal the sheet is not open to show. */
    val refusal: String? get() = (held as? TableColumnHeld.Other)?.sentence

    /** Removes a column; its values are kept for 30 days. */
    suspend fun remove(column: TableColumn): Boolean = change { session.removeTableColumn(tableId, column.id) }

    private suspend fun change(request: suspend () -> Unit): Boolean {
        if (busy) return false
        busy = true
        held = null
        try {
            request()
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            held = TableColumnHeld.Other(session.tablesFailure(error))
            return false
        } finally {
            busy = false
        }
    }
}

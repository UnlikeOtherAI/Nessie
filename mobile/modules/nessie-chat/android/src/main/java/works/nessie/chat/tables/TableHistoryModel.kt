package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessiePagingState

/** A table's change log, newest first, a page at a time, with what its sentences name. */
internal class TableHistoryModel(private val session: PageSession) {
    var entries by mutableStateOf<List<TableHistoryEntry>>(emptyList())
        private set
    var loading by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var paging by mutableStateOf<NessiePagingState>(NessiePagingState.Finished)
        private set
    /** The entry whose Restore is being written. */
    var restoring by mutableStateOf<Long?>(null)
        private set
    /** "Restored.", or why a restore was refused. */
    var note by mutableStateOf<String?>(null)
        private set

    private var cursor: String? = null
    private var removed: List<TableColumn> = emptyList()
    private var rowNames by mutableStateOf<Map<String, String>>(emptyMap())

    /** Reads the first page again, with the columns since removed and the rows it names. */
    suspend fun load(detail: TableDetail) {
        loading = entries.isEmpty()
        problem = null
        try {
            val page = session.tableHistory(detail.table.id, null)
            removed = session.tableBin().tables.firstOrNull { it.table.id == detail.table.id }
                ?.removedColumns.orEmpty()
            name(detail, page.entries)
            entries = page.entries
            cursor = page.cursor
            paging = if (page.cursor == null) NessiePagingState.Finished else NessiePagingState.More
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
        } finally {
            loading = false
        }
    }

    suspend fun more(detail: TableDetail) {
        val after = cursor ?: return
        if (paging == NessiePagingState.Loading) return
        paging = NessiePagingState.Loading
        try {
            val page = session.tableHistory(detail.table.id, after)
            name(detail, page.entries)
            entries = entries + page.entries
            cursor = page.cursor
            paging = if (page.cursor == null) NessiePagingState.Finished else NessiePagingState.More
        } catch (cancelled: CancellationException) {
            paging = NessiePagingState.More
            throw cancelled
        } catch (error: Exception) {
            paging = NessiePagingState.Failed(session.tablesFailure(error))
        }
    }

    /** Reads the first column of each row a single-row change touched. A row since deleted has no name. */
    private suspend fun name(detail: TableDetail, page: List<TableHistoryEntry>) {
        val ids = tableHistoryNamedRows(page)
        val first = detail.liveColumns.firstOrNull() ?: return
        if (ids.isEmpty()) return
        val keys = detail.liveColumns.map { it.key }
        val parts = TableQueryParts(filter = tableRowIdsPredicate(ids), hidden = keys.drop(1))
        val answer = session.tableQuery(detail.table.id, tableQueryDocument(detail.table.key, parts, keys))
        if (answer !is TableQueryResult.Records) return
        rowNames = rowNames + answer.rows.mapNotNull { row ->
            val text = row.values[first.key]?.let { session.tableCell(first.style, it) }.orEmpty()
            if (text.isEmpty()) null else row.id to text
        }
    }

    fun sentence(entry: TableHistoryEntry, detail: TableDetail): TableHistorySentence {
        val blank = session.tables("transfer.history.blank")
        return tableHistorySentence(
            entry,
            TableHistoryNames(
                column = { id -> (detail.columns + removed).firstOrNull { it.id == id } },
                rowName = { rowNames[it] },
                cellText = { column, value ->
                    val text = column?.let { session.tableCell(it.style, value) } ?: tableCellText(value)
                    text.ifEmpty { blank }
                },
                actor = session.tablesActorName(entry.actor),
                aRow = session.tables("transfer.history.aRow"),
                aColumn = session.tables("transfer.history.aColumn"),
            ),
        )
    }

    fun rowExists(id: String): Boolean = id in rowNames

    /** Puts back a removed column, or deleted rows 500 at a time. True when something changed. */
    suspend fun restore(detail: TableDetail, seq: Long, what: TableHistoryRestore): Boolean {
        if (restoring != null) return false
        restoring = seq
        note = null
        return try {
            var refusal: TableRefusal? = null
            when (what) {
                is TableHistoryRestore.Column -> session.restoreTableColumn(detail.table.id, what.columnId)
                is TableHistoryRestore.Rows -> what.ids.chunked(500).forEach { chunk ->
                    val body = JSONObject().put("table", detail.table.key).put("mode", "restore")
                        .put("ids", JSONArray(chunk))
                    val refused = session.tableWrite(detail.table.id, body).outcomes.firstOrNull { !it.isAccepted }
                    if (refusal == null) refusal = refused?.error
                }
            }
            note = refusal?.let { session.tablesRefusalMessage(tableOutcomeRefusal(it)) }
                ?: session.tables("transfer.history.restored")
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            note = session.tablesFailure(error)
            false
        } finally {
            restoring = null
        }
    }
}

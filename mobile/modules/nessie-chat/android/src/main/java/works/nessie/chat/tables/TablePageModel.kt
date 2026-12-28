package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessiePagingState

/** What one table's page holds between reads: the table, the bar's parts, and the rows or the
 * groups they select, page by page. Changing the parts runs the query again from the first page. */
internal class TablePageModel(private val session: PageSession, val tableId: String) {
    var detail by mutableStateOf<TableDetail?>(null)
        private set
    /** Why the table itself could not be read, while there is none to show. */
    var failure by mutableStateOf<String?>(null)
        private set
    /** What the bar has set: on All rows nothing, on a saved view what the view holds. */
    var parts by mutableStateOf(TableQueryParts.EMPTY)
    /** The open view's id; null on All rows. */
    var viewId by mutableStateOf<String?>(null)
        private set
    var rows by mutableStateOf<List<TableRow>>(emptyList())
        private set
    var groups by mutableStateOf<List<Map<String, TableCell>>>(emptyList())
        private set
    var paging by mutableStateOf<NessiePagingState>(NessiePagingState.Finished)
        private set
    /** How many rows the query matched, or groups while a summary shows. */
    var total by mutableStateOf<Int?>(null)
        private set
    var rowsLoading by mutableStateOf(false)
        private set
    /** The sentence for a read of the rows that failed; null when the last one held. */
    var rowsFailure by mutableStateOf<String?>(null)
        private set
    /** The columns and reserved fields a query can name. */
    var fields by mutableStateOf<Map<String, TableQueryField>>(emptyMap())
        private set
    var toast by mutableStateOf<String?>(null)
    /** Bumped to read the table and its rows again. */
    var revision by mutableStateOf(0)
        private set

    private var cursor: String? = null
    /** Which read of the rows is the current one; an answer to an older one is dropped. */
    private var read = 0
    /** The open view and when it last changed; a view changed since is opened again from itself. */
    private var viewStamp = ""
    /** The parts the rows on screen answer. */
    private var shownParts by mutableStateOf<TableQueryParts?>(null)

    /** Rows matching the query are left to read. */
    val hasMore: Boolean get() = cursor != null

    val selectedView: TableView? get() = detail?.views?.firstOrNull { it.id == viewId }

    val liveKeys: List<String> get() = detail?.liveColumns?.map { it.key } ?: emptyList()

    val pickable: List<TableQueryField> get() = detail?.tablePickableFields() ?: emptyList()

    /** Reading and editing are one permission; a full table takes no more rows. */
    val canAdd: Boolean get() = detail?.let { it.access.canEdit && !it.isFull } == true

    /** The columns the list shows: the live ones less the hidden, never none. */
    val shownColumns: List<TableColumn>
        get() {
            val live = detail?.liveColumns ?: return emptyList()
            val shown = live.filter { it.key !in parts.hidden }
            return shown.ifEmpty { live }
        }

    fun refresh() {
        session.readAfresh()
        revision++
    }

    /** Reads the table. The view the address names (`?view=`) is opened; a view changed since it
     * was opened is opened again from what it holds now. */
    suspend fun load(view: String?) {
        failure = null
        if (detail == null) session.keptRead { session.tableDetail(tableId) }?.let { show(it, view) }
        try {
            show(session.tableDetail(tableId), view)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val sentence = session.tablesFailure(error)
            when {
                error.readWithdrawn -> withdraw(sentence)
                detail == null -> failure = sentence
                else -> rowsFailure = sentence
            }
        }
    }

    private fun show(read: TableDetail, view: String?) {
        detail = read
        fields = session.tableQueryFields(read)
        adopt(read, view)
    }

    /** The table may no longer be seen: nothing of it stays on screen. */
    private fun withdraw(sentence: String) {
        read++
        detail = null
        fields = emptyMap()
        rows = emptyList()
        groups = emptyList()
        cursor = null
        total = null
        paging = NessiePagingState.Finished
        rowsLoading = false
        viewStamp = ""
        failure = sentence
    }

    private fun stamp(view: TableView?): String = view?.let { it.id + ":" + it.updatedAt } ?: "all"

    /** A view whose layout alone changed here: the bar keeps what it has set. */
    fun keptLayout(view: TableView) {
        viewStamp = stamp(view)
    }

    private fun adopt(read: TableDetail, routeView: String?) {
        val wanted = read.views.firstOrNull { it.id == routeView }
        val next = stamp(wanted)
        if (next == viewStamp) return
        viewStamp = next
        viewId = wanted?.id
        parts = tablePartsFromView(wanted)
    }

    /** Opens a view, or All rows for null: its query is what shows. */
    fun select(view: String?) {
        val held = detail ?: return
        if (view == viewId) return
        val wanted = held.views.firstOrNull { it.id == view }
        viewId = view
        viewStamp = stamp(wanted)
        parts = tablePartsFromView(wanted)
    }

    /** The query of what shows, for running it and for exporting it. */
    fun query(): TableQueryDocument? =
        detail?.let { tableQueryDocument(it.table.key, parts, liveKeys) }

    /** Runs the query from the first page, as deep as it was read before: a change someone else makes
     * takes no rows off the screen. An answer to an older read is dropped. */
    suspend fun run() {
        val document = query() ?: return
        val requested = parts
        val current = ++read
        val depth = if (shownParts == parts) rows.size else 0
        rowsLoading = true
        rowsFailure = null
        if (rows.isEmpty() && groups.isEmpty()) {
            val kept = session.keptRead { session.tableQuery(tableId, document) }
            if (kept != null && current == read && parts == requested) show(kept, appended = false, cached = true)
        }
        try {
            val answer = readTo(depth, document) { current == read }
            if (current == read && parts == requested) show(answer, appended = false)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (current != read) return
            rowsLoading = false
            // The page after was being read when this began, and its answer was dropped.
            if (paging == NessiePagingState.Loading) {
                paging = if (hasMore) NessiePagingState.More else NessiePagingState.Finished
            }
            val sentence = session.tablesRowsFailure(TableRefusalRead.of(error), parts.isNarrowed)
            if (error.readWithdrawn) {
                withdraw(sentence)
            } else {
                // A failed read keeps what is shown, unless that answers another filter or sort.
                if (shownParts != parts) {
                    rows = emptyList()
                    groups = emptyList()
                    total = null
                    cursor = null
                    paging = NessiePagingState.Finished
                }
                rowsFailure = sentence
            }
        }
    }

    /** The first pages of a query, until they hold this many rows. */
    private suspend fun readTo(depth: Int, document: TableQueryDocument, isWanted: () -> Boolean): TableQueryResult {
        val first = session.tableQuery(tableId, document)
        var held = first as? TableQueryResult.Records ?: return first
        while (held.rows.size < depth && isWanted()) {
            val cursor = held.cursor ?: break
            val next = session.tableQuery(tableId, document.next(cursor)) as? TableQueryResult.Records ?: break
            held = next.copy(rows = held.rows + next.rows)
        }
        return held
    }

    /** Reads the page after the one shown, while more remain. */
    suspend fun more() {
        val document = query() ?: return
        val after = cursor ?: return
        if (paging == NessiePagingState.Loading || rowsLoading || shownParts != parts) return
        val current = ++read
        paging = NessiePagingState.Loading
        try {
            val answer = session.tableQuery(tableId, document.next(after))
            if (current == read && shownParts == parts) show(answer, appended = true)
        } catch (cancelled: CancellationException) {
            paging = NessiePagingState.More
            throw cancelled
        } catch (error: Exception) {
            if (current != read) return
            val refusal = TableRefusalRead.of(error)
            if (error.readWithdrawn) {
                withdraw(session.tablesRefusalMessage(refusal))
            } else if (refusal.code == TableRefusalCode.INVALID_CURSOR) {
                // The rows changed while scrolling: read again from the top, as the sentence says.
                run()
            } else {
                paging = NessiePagingState.Failed(session.tablesRefusalMessage(refusal))
            }
        }
    }

    private fun show(answer: TableQueryResult, appended: Boolean, cached: Boolean = false) {
        rowsLoading = cached
        shownParts = parts
        total = answer.total
        when (answer) {
            is TableQueryResult.Records -> {
                rows = if (appended) rows + answer.rows else answer.rows
                groups = emptyList()
                cursor = answer.cursor
                paging = if (answer.cursor == null) NessiePagingState.Finished else NessiePagingState.More
            }
            is TableQueryResult.Aggregate -> {
                groups = answer.groups
                rows = emptyList()
                cursor = null
                paging = NessiePagingState.Finished
            }
        }
    }

    /** Shows the rows again where a summary showed, keeping the sorts that still name something. */
    fun showRows() {
        parts = parts.copy(summary = null, order = tableKeptOrder(parts.order, liveKeys))
    }

    /** A new empty row. Answers its id, or says why it was refused. */
    suspend fun addRow(): String? {
        val key = detail?.table?.key ?: return null
        val body = JSONObject().put("table", key).put("mode", "insert")
            .put("rows", JSONArray().put(JSONObject().put("values", JSONObject())))
        try {
            val outcome = session.tableWrite(tableId, body).outcomes.firstOrNull()
            if (outcome != null && outcome.isAccepted && outcome.id != null) return outcome.id
            toast = session.tablesRefusalMessage(tableOutcomeRefusal(outcome?.error))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            toast = session.tablesFailure(error)
        }
        return null
    }

    fun exportTotal(view: TableExportView): Int? =
        total?.takeIf { shownParts == view.parts && !rowsLoading && rowsFailure == null }

    fun canSelectRows(search: String): Boolean =
        parts.summary == null && search == parts.search && shownParts == parts &&
            !rowsLoading && rowsFailure == null && rows.isNotEmpty()

    /** A previous result or a saved read cannot supply a delete target. */
    fun deletion(search: String, selection: TableRowSelection?): TableRowDeletion? {
        val held = detail ?: return null
        if (!held.access.canEdit || held.table.deletedAt != null) return null
        if (!canSelectRows(search)) return null
        return tableRowDeletion(viewId, parts, shownParts, search, selection, total)
    }

    /** Deletes every row the filter and the search select, if they still number what was confirmed. */
    suspend fun deleteMatching(target: TableRowDeletion) {
        val key = detail?.table?.key ?: return
        val filter = target.parts.filter
            ?: TablePredicate.Field(TableFieldPredicate("id", TableComparison.IS_NOT_NULL))
        val body = JSONObject().put("table", key).put("mode", "deleteWhere")
            .put("where", filter.wire()).put("expectedCount", target.count)
        if (target.parts.trimmedSearch.isNotEmpty()) body.put("search", target.parts.trimmedSearch)
        try {
            val answer = session.tableWrite(tableId, body)
            val refused = answer.outcomes.firstOrNull { !it.isAccepted }
            toast = if (refused != null) {
                session.tablesRefusalMessage(tableOutcomeRefusal(refused.error))
            } else {
                session.tablesCount(
                    "query.bulk.deletedByFilter", answer.accepted,
                    "formatted" to session.tableCount(answer.accepted),
                )
            }
            refresh()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            toast = session.tablesFailure(error)
        }
    }

    /** Puts a deleted table back from the bin; its page then shows it as any other. */
    suspend fun restore() {
        try {
            session.restoreTable(tableId)
            refresh()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            toast = session.tablesFailure(error)
        }
    }
}

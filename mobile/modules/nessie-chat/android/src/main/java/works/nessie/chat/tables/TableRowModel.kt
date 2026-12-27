package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** What the row page is showing. */
internal sealed class TableRowPhase {
    object Loading : TableRowPhase()
    data class Failed(val sentence: String) : TableRowPhase()

    /** The row is not there any more. */
    object Gone : TableRowPhase()
    data class Shown(val detail: TableDetail, val row: TableRow) : TableRowPhase()

    /** This person deleted it, and can undo that. */
    object Deleted : TableRowPhase()
}

/** One row on a phone: the table, the row, what was typed over it, and what the server answered. */
internal class TableRowModel(private val session: PageSession, val tableId: String, val rowId: String) {
    var phase by mutableStateOf<TableRowPhase>(TableRowPhase.Loading)
        private set
    data class Draft(val text: String, val original: TableRow)

    /** Each field may have been started before a different live refresh. */
    var edits by mutableStateOf<Map<String, Draft>>(emptyMap())
        private set
    /** The sentence under a field the server or this phone refused, by column key. */
    var problems by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    /** A sentence for a failure no field carries. */
    var problem by mutableStateOf<String?>(null)
        private set
    /** Someone changed the row first: the sentence shown with "Use mine". */
    var conflict by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var toast by mutableStateOf<String?>(null)

    /** This person's values, held while a conflict asks about them. */
    private var mine: Map<String, TableCell> = emptyMap()

    /** A pull or a retry: asks the server even within moments of the last read. */
    suspend fun refresh() {
        session.readAfresh()
        load()
    }

    /** Someone wrote to a table: the row is read again, keeping what is being typed. */
    suspend fun liveRefresh() {
        if (phase !is TableRowPhase.Shown || busy) return
        session.readAfresh()
        load()
    }

    suspend fun load() {
        if (phase !is TableRowPhase.Shown) {
            val kept = session.keptRead { read() }
            if (kept is TableRowPhase.Shown) phase = kept
        }
        try {
            phase = read()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val sentence = session.tablesFailure(error)
            if (phase is TableRowPhase.Shown && !error.readWithdrawn) {
                problem = sentence
            } else {
                phase = TableRowPhase.Failed(sentence)
            }
        }
    }

    private suspend fun read(): TableRowPhase {
        val detail = session.tableDetail(tableId)
        val filter = TablePredicate.Field(
            TableFieldPredicate("id", TableComparison.EQUALS, value = TableCell.Text(rowId)),
        )
        val query = TableQueryDocument.Records(TableRecordsQuery(from = detail.table.key, filter = filter, take = 1))
        val answer = session.tableQuery(tableId, query) as? TableQueryResult.Records
        val row = answer?.rows?.firstOrNull()
        return if (row == null) TableRowPhase.Gone else TableRowPhase.Shown(detail, row)
    }

    /** The editor text of a column: what was typed, else what is stored. */
    fun text(column: TableColumn, row: TableRow): String = edits[column.key]?.text
        ?: tableEditText(column.style, row.values[column.key] ?: TableCell.Empty, session.copy.locale)

    fun set(key: String, text: String) {
        val row = (phase as? TableRowPhase.Shown)?.row ?: return
        edits = edits + (key to Draft(text, edits[key]?.original ?: row))
        problems = problems - key
    }

    /** Sends every field that changed, as one update naming the version the person saw. */
    suspend fun save() {
        val shown = phase as? TableRowPhase.Shown ?: return
        if (busy) return
        val values = LinkedHashMap<String, TableCell>()
        var version = shown.row.version
        val refused = LinkedHashMap<String, String>()
        for (column in shown.detail.liveColumns) {
            val draft = edits[column.key] ?: continue
            when (val input = tableCellInput(column.style, draft.text, session.copy.locale)) {
                is TableCellInput.Value -> {
                    val base = tableEditBase(draft.original, shown.row, column.key, input.cell) ?: continue
                    version = minOf(version, base.version)
                    values[column.key] = input.cell
                }
                is TableCellInput.Refused ->
                    refused[column.key] = session.tablesValueRefusal(input.code, column.style)
            }
        }
        problems = refused
        if (refused.isNotEmpty()) return
        if (values.isEmpty()) {
            edits = emptyMap()
            return
        }
        update(values, version)
    }

    /** "Use mine": this person's values over the row as it is now. */
    suspend fun useMine() {
        val shown = phase as? TableRowPhase.Shown ?: return
        if (busy || mine.isEmpty()) return
        conflict = null
        update(mine, shown.row.version)
    }

    private suspend fun update(values: Map<String, TableCell>, version: Int) {
        val detail = (phase as? TableRowPhase.Shown)?.detail ?: return
        busy = true
        problem = null
        conflict = null
        try {
            val wire = JSONObject()
            values.forEach { (key, cell) -> wire.put(key, cell.wire()) }
            val change = JSONObject().put("id", rowId).put("values", wire).put("ifVersion", version)
            val body = JSONObject().put("table", detail.table.key).put("mode", "update")
                .put("rows", JSONArray().put(change))
            val outcome = session.tableWrite(tableId, body).outcomes.firstOrNull()
            when {
                outcome == null -> problem = session.tables("save.noAnswer")
                outcome.isAccepted -> {
                    edits = emptyMap()
                    mine = emptyMap()
                    load()
                    toast = session.tables("phone.saved")
                }
                else -> refuse(outcome, values, detail)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
        } finally {
            busy = false
        }
    }

    private fun refuse(outcome: TableRowOutcome, values: Map<String, TableCell>, detail: TableDetail) {
        val code = outcome.error?.code
        val current = outcome.current
        if (code == TableRefusalCode.VERSION_CONFLICT.wire && current != null) {
            // The row now shows theirs; mine wait for "Use mine".
            mine = values
            edits = emptyMap()
            phase = TableRowPhase.Shown(detail, current)
            conflict = outcome.currentBy
                ?.let { session.tables("query.conflict.named", "name" to session.tablesActorName(it)) }
                ?: session.tables("conflict.title")
            return
        }
        // A refusal's path ends in the column it names: `/rows/0/values/email`.
        val key = outcome.error?.path?.split('/')?.lastOrNull { it.isNotEmpty() }
        val column = detail.liveColumns.firstOrNull { it.key == key }
        if (column != null && code != null) {
            problems = problems + (column.key to session.tablesValueRefusal(code, column.style))
        } else {
            problem = session.tablesRefusalMessage(tableOutcomeRefusal(outcome.error))
        }
    }

    /** To the bin, where it is kept for 30 days. */
    suspend fun delete() {
        if (write("delete")) phase = TableRowPhase.Deleted
    }

    /** Undo of this person's delete. */
    suspend fun restore() {
        if (write("restore")) load()
    }

    /** Writes this one row by id; true when the server took it. */
    private suspend fun write(mode: String): Boolean {
        if (busy) return false
        busy = true
        problem = null
        try {
            val detail = session.tableDetail(tableId)
            val body = JSONObject().put("table", detail.table.key).put("mode", mode)
                .put("ids", JSONArray().put(rowId))
            val outcome = session.tableWrite(tableId, body).outcomes.firstOrNull()
            if (outcome?.isAccepted == true) return true
            problem = session.tablesRefusalMessage(tableOutcomeRefusal(outcome?.error))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
        } finally {
            busy = false
        }
        return false
    }
}

/** The refusal of one row's outcome, as the sentences read it. */
internal fun tableOutcomeRefusal(error: TableRefusal?) = TableRefusalRead(
    code = TableRefusalCode.of(error?.code.orEmpty()),
    status = null,
    count = error?.count,
    examples = error?.examples,
    alternatives = error?.alternatives,
    rowIds = error?.rowIds,
)

package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** The writes a grid makes, one at a time and in the order they were made, so a second change of a row
 * names the version the first one answered with instead of being refused as someone else's
 * (`useRowWrites.ts` on the web). They outlive the screen, so a change made just before leaving still
 * arrives. Nothing waits for the rows to be read again: `settled` is called once, after the last write of
 * a run. The same rules live in ios/Tables/TableRowWrites.swift. */
internal class TableRowWrites(
    private val page: PageSession, private val tableId: String, private val settled: () -> Unit,
) {
    /** What the server answered to one changed cell. */
    sealed class Answer {
        data class Saved(val version: Int) : Answer()

        /** Someone changed the row first: the row as it is now, and who that was. */
        data class Theirs(val row: TableRow, val actor: TableActor?) : Answer()
        data class Refused(val sentence: String) : Answer()
    }

    /** What became of a block of rows. */
    class BlockAnswer {
        val accepted = mutableMapOf<String, Int>()
        val made = mutableListOf<TableRow>()
        var refused = 0

        /** The write itself failed, and why. */
        var failure: String? = null
    }

    private val sender = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var last: Job? = null
    private var waiting = 0

    /** Held while anything is on its way: the page's own session ends with the page. */
    private var kept: KeptPage? = null

    /** The version each row's last accepted write answered with, before any read brings it back. */
    private val versions = mutableMapOf<String, Int>()

    /** Runs one piece of work after the ones before it. */
    fun inTurn(work: suspend () -> Unit) {
        if (waiting == 0) kept = page.keep()
        waiting += 1
        val before = last
        last = sender.launch {
            before?.join()
            try {
                work()
            } finally {
                waiting -= 1
                if (waiting == 0) {
                    kept?.release()
                    kept = null
                    settled()
                }
            }
        }
    }

    private suspend fun write(body: JSONObject): TableWriteResult = (kept?.session ?: page).tableWrite(tableId, body)

    private fun versionOf(row: TableRow): Int = maxOf(row.version, versions[row.id] ?: 0)

    private fun remember(rowId: String, version: Int) {
        versions[rowId] = maxOf(version, versions[rowId] ?: 0)
    }

    private fun wire(values: Map<String, TableCell>): JSONObject =
        JSONObject().apply { values.forEach { (key, value) -> put(key, value.wire()) } }

    private fun update(row: TableRow, values: Map<String, TableCell>): JSONObject =
        JSONObject().put("id", row.id).put("values", wire(values)).put("ifVersion", versionOf(row))

    private fun body(table: String, mode: String, rows: List<JSONObject>): JSONObject =
        JSONObject().put("table", table).put("mode", mode).put("rows", JSONArray(rows))

    /** One changed cell, naming the version of the row the person saw. */
    suspend fun change(row: TableRow, column: TableColumn, value: TableCell, table: String): Answer {
        val outcome = try {
            write(body(table, "update", listOf(update(row, mapOf(column.key to value))))).outcomes.firstOrNull()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            return Answer.Refused(
                page.tablesRefusalMessage(TableRefusalRead.of(error), target = column.style.type.refusalTarget),
            )
        }
        if (outcome == null) return Answer.Refused(page.tables("save.noAnswer"))
        val version = outcome.version
        if (outcome.isAccepted && version != null) {
            remember(row.id, version)
            return Answer.Saved(version)
        }
        val error = outcome.error ?: return Answer.Refused(page.tables("save.noAnswer"))
        val current = outcome.current
        if (error.code == TableRefusalCode.VERSION_CONFLICT.wire && current != null) {
            // Only "Use mine" may retry against this version. Queued edits keep theirs.
            return Answer.Theirs(current, outcome.currentBy)
        }
        return Answer.Refused(page.tablesValueRefusal(error.code, column.style))
    }

    /** A pasted or cleared block: one update for every row it lands on. Rows someone changed meanwhile
     * are left as they are and counted. */
    suspend fun change(updates: List<TablePastePlan.Update>, table: String): BlockAnswer =
        inCalls(updates, table, "update", { update(it.row, it.values) }) { answer, _, outcome ->
            val id = outcome.id
            val version = outcome.version
            if (outcome.isAccepted && id != null && version != null) {
                remember(id, version)
                answer.accepted[id] = version
            }
        }

    /** New rows, with what they hold. */
    suspend fun add(rows: List<Map<String, TableCell>>, table: String): BlockAnswer =
        inCalls(rows, table, "insert", { JSONObject().put("values", wire(it)) }) { answer, values, outcome ->
            val id = outcome.id
            val version = outcome.version
            if (outcome.isAccepted && id != null && version != null) {
                answer.made += TableRow(id, version, values)
            } else if (rows.size == 1) {
                answer.failure = page.tablesRefusalMessage(tableOutcomeRefusal(outcome.error))
            }
        }

    /** The rows of a block, as many to a call as one takes. A call that fails ends it. */
    private suspend fun <T> inCalls(
        items: List<T>, table: String, mode: String, wire: (T) -> JSONObject,
        read: (BlockAnswer, T, TableRowOutcome) -> Unit,
    ): BlockAnswer {
        val answer = BlockAnswer()
        for (chunk in items.chunked(ROWS_PER_CALL)) {
            try {
                val result = write(body(table, mode, chunk.map(wire)))
                chunk.zip(result.outcomes).forEach { (item, outcome) -> read(answer, item, outcome) }
                answer.refused += result.refused
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                answer.failure = page.tablesFailure(error)
                return answer
            }
        }
        return answer
    }

    private companion object {
        /** The most rows one call takes (`maxRowsPerWrite`). */
        const val ROWS_PER_CALL = 500
    }
}

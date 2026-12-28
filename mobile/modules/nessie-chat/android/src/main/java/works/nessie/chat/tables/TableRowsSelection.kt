package works.nessie.chat

import androidx.compose.runtime.Composable
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Export keeps the search as typed and the columns and order at the time the sheet opened. */
internal class TableExportView(tableKey: String, current: TableQueryParts, search: String, liveKeys: List<String>) {
    val parts = current.copy(search = search)
    val query = tableQueryDocument(tableKey, parts, liveKeys)
}

/** The rows a selection or an answer names, for Export to send (`TableExportRowsTarget` on the web). */
internal sealed class TableExportTarget {
    /** Ticked rows, by id. */
    data class Ids(val ids: List<String>) : TableExportTarget()

    /** Every row the bar's filter and search match. */
    data class Matching(val filter: TablePredicate?, val search: String, val total: Int) : TableExportTarget()

    /** The rows an answer counted. */
    data class Answer(val query: TableQueryDocument, val total: Int?) : TableExportTarget()

    /** How many rows it names, when that is known. */
    val count: Int?
        get() = when (this) {
            is Ids -> ids.size
            is Matching -> total
            is Answer -> total
        }

    /** The rows as a query on the table, keeping the columns that show (`targetQuery`). */
    fun document(tableKey: String, showing: TableQueryDocument?): TableQueryDocument {
        val select = (showing as? TableQueryDocument.Records)?.query?.select
        fun records(filter: TablePredicate?, search: String?, columns: List<String>?) = TableQueryDocument.Records(
            TableRecordsQuery(
                from = tableKey, select = columns, filter = filter, search = search, order = emptyList(),
                take = TableQueryLimit.PAGE_ROWS,
            ),
        )
        return when (this) {
            is Ids -> records(tableRowIdSets(ids), null, select)
            is Matching -> records(filter, search.ifEmpty { null }, select)
            // A counted answer exports the rows it counted, not the one-line count.
            is Answer -> if (query is TableQueryDocument.Records) query
            else records(query.filter, query.search, null)
        }
    }
}

private const val ID_SET_SIZE = 100
private const val ID_SETS = 16
private const val ROWS_PER_WRITE = 500

/** Ticked rows as a filter: sets of 100, joined by "any of", as many as a group holds (`rowIdsWhere`). */
internal fun tableRowIdSets(ids: List<String>): TablePredicate {
    val sets = ids.chunked(ID_SET_SIZE).take(ID_SETS).map { set ->
        TablePredicate.Field(
            TableFieldPredicate(field = "id", comparison = TableComparison.ANY_OF, values = set.map(TableCell::Text)),
        )
    }
    return sets.singleOrNull() ?: TablePredicate.AnyOf(sets)
}

/** The rows picked on the page: some by id, or every row the bar's filter and search match. */
internal sealed class TableRowSelection {
    data class Ids(val ids: Set<String>) : TableRowSelection()
    object All : TableRowSelection()

    fun contains(id: String): Boolean = this !is Ids || id in ids

    /** Unticking one of "all" leaves the rows read so far, less that one (`toggleRow`). */
    fun toggled(id: String, loaded: List<String>): TableRowSelection {
        val held = if (this is Ids) ids else loaded.toSet()
        return Ids(if (id in held) held - id else held + id)
    }

    fun count(matching: Int): Int = if (this is Ids) ids.size else matching
}

/** A count alone cannot distinguish two searches or two sets of ticked rows.
 * A null selection means the menu action for every row matching a filter. */
internal data class TableRowDeletion(
    val viewId: String?,
    val parts: TableQueryParts,
    val selection: TableRowSelection?,
    val count: Int,
)

internal fun tableRowDeletion(
    viewId: String?, parts: TableQueryParts, shown: TableQueryParts?, search: String,
    selection: TableRowSelection?, total: Int?,
): TableRowDeletion? {
    if (parts != shown || search != parts.search || parts.summary != null) return null
    if (selection == null && !parts.isNarrowed) return null
    if (total == null || total <= 0) return null
    val count = selection?.count(total) ?: total
    return if (count > 0) TableRowDeletion(viewId, parts, selection, count) else null
}

/** "3 rows selected" · Delete 3 rows · Export selected · Clear. */
@Composable
internal fun TableSelectionBar(
    session: PageSession, count: Int, canDelete: Boolean, delete: () -> Unit, export: () -> Unit, clear: () -> Unit,
) {
    val formatted = "formatted" to session.tableCount(count)
    TableStack {
        NessieText(session.tablesCount("bulk.selected", count, formatted), role = NessieTextRole.Label)
        NessieButtonRow {
            if (count > 0) {
                if (canDelete) {
                    NessieButton(
                        session.tablesCount("bulk.delete", count, formatted), onClick = delete,
                        size = NessieButtonSize.Compact, destructive = true,
                    )
                }
                NessieButton(session.tables("bulk.export"), onClick = export, size = NessieButtonSize.Compact)
            }
            NessieButton(session.tables("bulk.clear"), onClick = clear, size = NessieButtonSize.Compact)
        }
    }
}

/** Deletes or restores rows by id, 500 to a call. Answers the ids that went and why any did not. */
private suspend fun TablePageModel.writeRows(
    session: PageSession, mode: String, ids: List<String>,
): Pair<List<String>, String?> {
    val key = detail?.table?.key ?: return emptyList<String>() to session.tables("save.noAnswer")
    val accepted = mutableListOf<String>()
    var problem: String? = null
    try {
        ids.chunked(ROWS_PER_WRITE).forEach { chunk ->
            val body = JSONObject().put("table", key).put("mode", mode).put("ids", JSONArray(chunk))
            val answer = session.tableWrite(tableId, body)
            accepted += answer.outcomes.filter { it.isAccepted }.mapNotNull { it.id }
            answer.outcomes.firstOrNull { !it.isAccepted }?.let {
                problem = session.tablesRefusalMessage(tableOutcomeRefusal(it.error))
            }
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        problem = session.tablesFailure(error)
    }
    refresh()
    return accepted to problem
}

/** Deletes ticked rows and says how many went; the ids come back for Undo. */
internal suspend fun TablePageModel.deleteTicked(session: PageSession, ids: List<String>): Pair<String, List<String>>? {
    val (deleted, problem) = writeRows(session, "delete", ids)
    if (deleted.isEmpty()) {
        problem?.let { toast = it }
        return null
    }
    val sentence = session.tablesCount("bulk.deleted", deleted.size, "formatted" to session.tableCount(deleted.size))
    val message = problem?.let { "$sentence $it" } ?: sentence
    toast = message
    return message to deleted
}

/** Puts deleted rows back, for Undo. */
internal suspend fun TablePageModel.restoreTicked(session: PageSession, ids: List<String>) {
    writeRows(session, "restore", ids).second?.let { toast = it }
}

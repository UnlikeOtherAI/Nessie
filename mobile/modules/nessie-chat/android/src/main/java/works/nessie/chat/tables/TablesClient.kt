package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

// Every `/api/v1/tables` route, typed from `packages/schemas` (the admin's
// `api-tables.ts`, `api-rows.ts` and `api-transfer.ts`). Each table and column
// change answers the table's detail, so the screen that made the change shows it at once.

/** Where the tables screens are. A table opened from a project's list stays inside the project. */
internal object TablesAddress {
    const val TEAM_LIST = "/knowledge-base/tables"
    const val DELETED = "/knowledge-base/tables/deleted"

    fun list(projectId: String?): String =
        if (projectId == null) TEAM_LIST else "${projPath(projectId, "docs")}/tables"

    fun importStep(projectId: String?): String = list(projectId) + "/import"

    fun table(tableId: String, projectId: String?, view: String? = null): String {
        val base = list(projectId) + "/" + segment(tableId)
        return if (view.isNullOrEmpty()) base else "$base?view=${segment(view)}"
    }

    fun row(tableId: String, rowId: String, projectId: String?, view: String? = null): String {
        val base = table(tableId, projectId) + "/rows/" + segment(rowId)
        return if (view.isNullOrEmpty()) base else "$base?view=${segment(view)}"
    }

    /** The table's own address, the one a copied link and a conversation card carry. */
    fun teamTable(tableId: String, view: String? = null): String = table(tableId, null, view)
}

/** Who can see a table: the whole team, or one project. */
internal sealed class TableAudience {
    object Team : TableAudience()
    data class Project(val id: String) : TableAudience()

    /** The audience of a table as it is served. */
    companion object {
        fun of(table: TableItem): TableAudience = table.projectId?.let(::Project) ?: Team
    }
}

private const val TABLES_ROOT = "/api/v1/tables"

/** `database_being_created` answers with `Retry-After: 2`: wait that long, for up to two minutes. */
private const val READY_WAITS = 60

private fun tablePath(id: String): String = "$TABLES_ROOT/${segment(id)}"

private fun columnPath(tableId: String, columnId: String): String =
    tablePath(tableId) + "/columns/" + segment(columnId)

/** Runs a request again every two seconds while the team's database is being made, telling
 * `onWaiting` before each wait so the screen can say what is happening. */
private suspend fun <T> whileGettingReady(onWaiting: (() -> Unit)?, request: suspend () -> T): T {
    var waits = 0
    while (true) {
        try {
            return request()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val waiting = TableRefusalRead.of(error).code?.isGettingReady == true
            if (!waiting || waits >= READY_WAITS) throw error
            waits += 1
            onWaiting?.invoke()
            delay(2_000)
        }
    }
}

/** Whether Tables is on for this deployment: `features.tables` from `GET /api/auth/me`. */
internal suspend fun PageSession.tablesEnabled(): Boolean = get("/api/auth/me").obj("features").optBoolean("tables")

/** The list, which never creates a database. */
internal suspend fun PageSession.tablesList(projectId: String?): TableListResponse {
    val query = if (projectId == null) "" else "?projectId=${segment(projectId)}"
    return TableListResponse.of(get(TABLES_ROOT + query))
}

internal suspend fun PageSession.tableDetail(tableId: String): TableDetail = TableDetail.of(get(tablePath(tableId)))

/** Create a table. The first one also creates the team's database. */
internal suspend fun PageSession.createTable(
    name: String, description: String?, projectId: String?, columns: JSONArray? = null,
    onWaiting: (() -> Unit)? = null,
): TableDetail {
    val body = JSONObject().put("name", name)
    if (columns != null) body.put("columns", columns)
    if (description != null) body.put("description", description)
    if (projectId != null) body.put("projectId", projectId)
    return whileGettingReady(onWaiting) { TableDetail.of(post(TABLES_ROOT, body)) }
}

/** Rename, describe, or change who can see a table. */
internal suspend fun PageSession.updateTable(
    tableId: String, name: String?, description: String?, audience: TableAudience? = null,
): TableDetail {
    val body = JSONObject()
    if (name != null) body.put("name", name)
    if (description != null) body.put("description", description)
    // `projectId` as the wire carries it: null is the whole team's.
    if (audience != null) body.put("projectId", (audience as? TableAudience.Project)?.id ?: JSONObject.NULL)
    return TableDetail.of(exchange(tablePath(tableId), "PATCH", body).obj("data"))
}

/** To the bin: kept for 30 days. */
internal suspend fun PageSession.deleteTable(tableId: String): TableDetail =
    TableDetail.of(exchange(tablePath(tableId), "DELETE").obj("data"))

/** Back from the bin. */
internal suspend fun PageSession.restoreTable(tableId: String): TableDetail =
    TableDetail.of(post(tablePath(tableId) + "/restore", JSONObject()))

/** Deleted tables, and per live table its removed columns and deleted rows. */
internal suspend fun PageSession.tableBin(): TableBin = TableBin.of(get("$TABLES_ROOT/bin"))

/** Delete everything in the bin for good. */
internal suspend fun PageSession.emptyTableBin() {
    exchange("$TABLES_ROOT/bin/empty", "POST", JSONObject())
}

internal suspend fun PageSession.addTableColumn(tableId: String, column: JSONObject): TableDetail =
    TableDetail.of(post(tablePath(tableId) + "/columns", column))

/** Rename, describe, change the choices or the type of a column. */
internal suspend fun PageSession.updateTableColumn(
    tableId: String, columnId: String, update: JSONObject,
): TableDetail = TableDetail.of(exchange(columnPath(tableId, columnId), "PATCH", update).obj("data"))

/** Remove a column: its values are kept for 30 days. */
internal suspend fun PageSession.removeTableColumn(tableId: String, columnId: String): TableDetail =
    TableDetail.of(exchange(columnPath(tableId, columnId), "DELETE").obj("data"))

internal suspend fun PageSession.restoreTableColumn(tableId: String, columnId: String): TableDetail =
    TableDetail.of(post(columnPath(tableId, columnId) + "/restore", JSONObject()))

/** The whole new order of the live columns. */
internal suspend fun PageSession.reorderTableColumns(tableId: String, columnIds: List<String>): TableDetail =
    TableDetail.of(post(tablePath(tableId) + "/columns/order", JSONObject().put("columnIds", JSONArray(columnIds))))

/** What changing a column to another type would empty, asked before the change is saved. */
internal suspend fun PageSession.tableColumnTypePreview(
    tableId: String, columnId: String, kind: TableColumnKind, options: JSONObject,
): TableTypeChangePreview {
    val body = JSONObject().put("kind", kind.wire)
    if (options.length() > 0) body.put("options", options)
    return TableTypeChangePreview.of(post(columnPath(tableId, columnId) + "/type-preview", body))
}

/** One query, run once: a count, a summary, or one page of rows. */
internal suspend fun PageSession.tableQuery(tableId: String, document: TableQueryDocument): TableQueryResult =
    TableQueryResult.of(post(tablePath(tableId) + "/query", document.wire()))

/** Plain language in, a query document out; nothing is run. */
internal suspend fun PageSession.tableQueryDraft(tableId: String, text: String): TableQueryDraft =
    TableQueryDraft.of(post(tablePath(tableId) + "/query-draft", JSONObject().put("text", text)))

/** `writeRows` in any mode. The path names the table. */
internal suspend fun PageSession.tableWrite(tableId: String, body: JSONObject): TableWriteResult =
    TableWriteResult.of(post(tablePath(tableId) + "/rows", body)).also { TablesOwnWrites.note(it.seq) }

/** The change log, newest first, a page at a time. */
internal suspend fun PageSession.tableHistory(tableId: String, cursor: String?): TableHistoryPage {
    val query = if (cursor == null) "" else "?cursor=${segment(cursor)}"
    return TableHistoryPage.of(get(tablePath(tableId) + "/history" + query))
}

internal suspend fun PageSession.saveTableView(
    tableId: String, name: String, query: TableQueryDocument, layout: TableViewLayout?,
): TableView {
    val body = JSONObject().put("name", name).put("query", query.wire())
    if (layout != null) {
        val widths = JSONObject()
        layout.widths.forEach { (key, value) -> widths.put(key, value) }
        val footer = JSONObject()
        layout.footer.forEach { (key, value) -> footer.put(key, value) }
        body.put("layout", JSONObject().put("hiddenColumns", JSONArray(layout.hiddenColumns))
            .put("widths", widths).put("footer", footer))
    }
    return TableView.of(post(tablePath(tableId) + "/views", body))
}

internal suspend fun PageSession.updateTableView(tableId: String, viewId: String, body: JSONObject): TableView =
    TableView.of(exchange(tablePath(tableId) + "/views/" + segment(viewId), "PATCH", body).obj("data"))

internal suspend fun PageSession.deleteTableView(tableId: String, viewId: String) {
    exchange(tablePath(tableId) + "/views/" + segment(viewId), "DELETE")
}

/** Read a file or a document and propose its columns. Nothing is stored and no database is made. */
internal suspend fun PageSession.previewTableImport(source: JSONObject): TableImportProposal =
    TableImportProposal.of(post("$TABLES_ROOT/imports/preview", source))

/** Start an import: the source again, the reviewed mapping, and a new table's name or the table to add to. */
internal suspend fun PageSession.startTableImport(body: JSONObject, onWaiting: (() -> Unit)? = null): TableImport =
    whileGettingReady(onWaiting) { TableImport.of(post("$TABLES_ROOT/imports", body)) }

/** An import's progress and skipped rows. */
internal suspend fun PageSession.tableImportProgress(importId: String): TableImport =
    TableImport.of(get("$TABLES_ROOT/imports/" + segment(importId)))

/** The whole table, or every row a query matches, as a CSV or Excel file: a file of that name in the
 * app's cache, to hand to the share sheet. */
internal suspend fun PageSession.exportTable(
    tableId: String, format: String, query: TableQueryDocument?, cache: File, fileName: String,
): File {
    val body = JSONObject().put("format", format)
    if (query != null) body.put("query", query.wire())
    return previewAttachment(tablePath(tableId) + "/export", cache, Long.MAX_VALUE, body) { fetched ->
        // The answer's own file is removed on the way out, so the export keeps a copy under its name.
        val target = tableShareFile(cache, fileName)
        fetched.copyTo(target, overwrite = true)
        target
    }
}

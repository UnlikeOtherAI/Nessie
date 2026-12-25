package works.nessie.chat

import androidx.compose.runtime.Composable

/** `…/tables` (the team's or a project's), one table under it, Recently deleted, and `…/tables/import`,
 * the list with the import open. */
@Composable
internal fun ProjectTablesPage(
    session: PageSession,
    projectId: String?,
    tableId: String?,
    deleted: Boolean,
    rowId: String? = null,
) {
    when {
        deleted -> TablesBinPage(session, projectId)
        tableId == "import" -> TablesListPage(session, projectId, importLink = TableImportLink.of(session.uri))
        tableId != null && rowId != null -> TableRowPage(session, tableId, rowId, projectId)
        tableId != null -> TablePage(session, tableId, projectId)
        else -> TablesListPage(session, projectId, opensCreate = session.uri.getQueryParameter("create") == "1")
    }
}

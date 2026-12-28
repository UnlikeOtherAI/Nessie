package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** What a table's page holds for Import rows and Export. */
internal class TableTransfersState(private val session: PageSession) {
    var importer by mutableStateOf(TableImportModel(session))
        private set
    val export = TableExportModel(session)
    val history = TableHistoryModel(session)
    var showHistory by mutableStateOf(false)
    var showImport by mutableStateOf(false)
    var showExport by mutableStateOf(false)

    fun openImport(detail: TableDetail, projectId: String?) {
        importer = TableImportModel(session, detail, projectId)
        showImport = true
    }

    fun openExport(model: TablePageModel, search: String, target: TableExportTarget? = null) {
        val detail = model.detail ?: return
        export.prepare(TableExportView(detail.table.key, model.parts, search, model.liveKeys), target)
        showExport = true
    }
}

/** Export and History for anyone who can read the table; Import rows for someone who may edit it.
 * `showAsTable` is the item of a page too narrow to show the grid by itself. */
internal fun transferMenu(
    session: PageSession, model: TablePageModel, transfers: TableTransfersState, projectId: String?,
    showAsTable: NessieMenuItem?, search: String, selectAll: () -> Unit,
): List<List<NessieMenuItem>> {
    val detail = model.detail ?: return emptyList()
    if (detail.table.deletedAt != null) return emptyList()
    val export = NessieMenuItem(session.tables("page.export"), icon = NessieIconName.Download) {
        transfers.openExport(model, search)
    }
    val history = NessieMenuItem(session.tables("page.history"), icon = NessieIconName.History) {
        transfers.showHistory = true
    }
    val picking = if (!model.canSelectRows(search)) emptyList() else listOf(
        NessieMenuItem(session.tables("selection.all"), icon = NessieIconName.Check, onClick = selectAll),
    )
    val showing = listOfNotNull(showAsTable)
    if (!detail.access.canEdit) return listOf(listOf(export, history) + picking + showing)
    val import = NessieMenuItem(session.tables("page.importRows"), icon = NessieIconName.Upload) {
        transfers.openImport(detail, projectId)
    }
    return listOf(listOf(import, export, history) + picking + showing)
}

@Composable
internal fun TableTransferSheets(
    session: PageSession, model: TablePageModel, transfers: TableTransfersState, projectId: String?,
) {
    val detail = model.detail ?: return
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val export = transfers.export

    TableImportSheet(
        session, transfers.importer, transfers.showImport, onClose = { transfers.showImport = false },
    ) { id ->
        transfers.showImport = false
        if (id == detail.table.id) model.refresh() else session.open(TablesAddress.table(id, projectId))
    }

    NessieSheet(
        title = session.tables("transfer.history.title"),
        isPresented = transfers.showHistory,
        onClose = { transfers.showHistory = false },
        size = NessieSheetSize.Large,
    ) {
        TableHistoryList(
            session, transfers.history, detail,
            openRow = { id ->
                transfers.showHistory = false
                session.open(TablesAddress.row(detail.table.id, id, projectId))
            },
            showRows = { rows ->
                model.parts = model.parts.copy(summary = null, filter = rows.filter, search = rows.search)
                transfers.showHistory = false
            },
            changed = { model.refresh() },
        )
    }
    NessieSheet(
        title = session.tables("transfer.export.title"),
        isPresented = transfers.showExport,
        onClose = { transfers.showExport = false },
        confirm = NessieSheetAction(
            title = if (export.busy) session.tables("transfer.export.preparing")
            else session.tables("transfer.export.export"),
            enabled = !export.busy && !export.selectionTooLarge,
            isLoading = export.busy,
        ) {
            scope.launch {
                val file = export.run(detail, context.cacheDir) ?: return@launch
                transfers.showExport = false
                if (session.active()) context.shareTableFile(file, tableExportMime(export.format))
            }
        },
    ) {
        val view = export.view ?: return@NessieSheet
        TableExportForm(
            session, export, detail,
            offersViewExport = view.parts.offersViewExport,
            total = model.exportTotal(view),
            summarised = view.parts.summary != null,
        )
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** What a table's page can open over itself. */
internal enum class TableSheet { FILTER, SORT, COLUMNS, SUMMARISE, SAVE_VIEW, ASK, FIELDS, SETTINGS }

/** The sheet the page shows and the drafts the sheets hold. */
internal class TableSheetsState(session: PageSession, tableId: String) {
    var open by mutableStateOf<TableSheet?>(null)
        private set
    /** The ask sheet is showing the bar's filter instead: the question is being built by hand. */
    var askingFilter by mutableStateOf(false)
    /** The drafted query "Change it" opened the filter on. */
    var changedPlan by mutableStateOf<TableQueryDocument?>(null)
    val filter = TableFilterDraftModel(session, tableId)
    val sort = TableSortDraft()
    val columns = TableColumnsDraft()
    val summarise = TableSummariseDraft()
    val saveView = TableSaveViewDraft()
    val fields = TableFieldsModel(session, tableId)
    val settings = TableSettingsModel(session)
    var askingDeleteTable by mutableStateOf(false)

    /** Opens a sheet on a fresh copy of what the bar has set. */
    fun show(sheet: TableSheet, model: TablePageModel) {
        when (sheet) {
            TableSheet.FILTER -> filter.prepare(model.parts.filter, model.fields, model.pickable)
            TableSheet.SORT -> sort.order = model.parts.order
            TableSheet.COLUMNS -> columns.hidden = model.parts.hidden
            TableSheet.SUMMARISE -> summarise.load(model.parts.summary)
            TableSheet.SAVE_VIEW -> saveView.prepare(model.selectedView?.name)
            TableSheet.ASK, TableSheet.FIELDS -> Unit
            TableSheet.SETTINGS -> model.detail?.let { settings.prepare(it.table) }
        }
        open = sheet
    }

    fun close() {
        open = null
        askingFilter = false
    }
}

/** Apply in the ask sheet's filter: the bar's filter, or the drafted query with its filter changed. */
private fun applyAsked(model: TablePageModel, sheets: TableSheetsState) {
    val plan = sheets.changedPlan
    if (plan == null) {
        model.parts = model.parts.copy(filter = sheets.filter.predicate)
        return
    }
    val parts = if (tablesAnswersInPanel(plan)) {
        TableQueryParts(hidden = model.parts.hidden, search = plan.search ?: "")
    } else {
        tablePartsFromQuery(plan, model.parts.hidden)
    }
    model.parts = parts.copy(filter = if (sheets.filter.undrawable) plan.filter else sheets.filter.predicate)
}

/** The bar's sheets and Ask a question, over the table's page. */
@Composable
internal fun TableSheets(
    session: PageSession, model: TablePageModel, sheets: TableSheetsState, search: String,
    /** Export the rows an answer counted. */
    exportRows: (TableExportTarget) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val apply = session.tables("query.code.apply")

    fun applying(change: () -> Unit) = NessieSheetAction(apply) {
        change()
        sheets.close()
    }

    // "Build it by hand" turns the ask sheet into the Filter sheet: one sheet cannot open another under itself.
    NessieSheet(
        title = if (sheets.askingFilter) session.tables("bar.filter") else session.tables("query.ask.title"),
        isPresented = sheets.open == TableSheet.ASK,
        onClose = sheets::close,
        size = NessieSheetSize.Large,
        confirm = if (sheets.askingFilter) {
            applying { applyAsked(model, sheets) }
        } else null,
    ) {
        if (sheets.askingFilter) {
            TableFilterEditor(session, sheets.filter)
        } else {
            TableAskEditor(
                session, model,
                buildByHand = {
                    sheets.changedPlan = null
                    sheets.filter.prepare(model.parts.filter, model.fields, model.pickable)
                    sheets.askingFilter = true
                },
                changeIt = { plan ->
                    sheets.changedPlan = plan
                    sheets.filter.prepare(plan.filter, model.fields, model.pickable)
                    sheets.askingFilter = true
                },
                exportRows = { target ->
                    sheets.close()
                    exportRows(target)
                },
                onClose = sheets::close,
            )
        }
    }

    NessieSheet(
        title = session.tables("bar.filter"),
        isPresented = sheets.open == TableSheet.FILTER,
        onClose = sheets::close,
        size = NessieSheetSize.Large,
        confirm = applying { model.parts = model.parts.copy(filter = sheets.filter.predicate) },
    ) {
        TableFilterEditor(session, sheets.filter)
    }

    NessieSheet(
        title = session.tables("bar.sort"),
        isPresented = sheets.open == TableSheet.SORT,
        onClose = sheets::close,
        size = NessieSheetSize.Large,
        confirm = applying { model.parts = model.parts.copy(order = sheets.sort.order) },
    ) {
        TableSortEditor(session, sheets.sort, session.tablesSortOptions(model))
    }

    NessieSheet(
        title = session.tables("bar.columns"),
        isPresented = sheets.open == TableSheet.COLUMNS,
        onClose = sheets::close,
        confirm = applying { model.parts = model.parts.copy(hidden = sheets.columns.hidden) },
    ) {
        TableColumnsEditor(session, sheets.columns, model.detail?.liveColumns.orEmpty())
    }

    NessieSheet(
        title = session.tables("bar.summarise"),
        isPresented = sheets.open == TableSheet.SUMMARISE,
        onClose = sheets::close,
        size = NessieSheetSize.Large,
        confirm = applying { model.parts = sheets.summarise.applied(model.parts, model.liveKeys) },
    ) {
        TableSummariseEditor(
            session, sheets.summarise, model.pickable,
            showRows = {
                model.showRows()
                sheets.summarise.load(null)
            },
        )
    }

    NessieSheet(
        title = session.tables("bar.saveView"),
        isPresented = sheets.open == TableSheet.SAVE_VIEW,
        onClose = sheets::close,
        confirm = NessieSheetAction(
            title = session.tables("query.saveView.save"),
            enabled = sheets.saveView.name.trim().isNotEmpty() && !sheets.saveView.saving,
            isLoading = sheets.saveView.saving,
        ) {
            scope.launch {
                // The saved view is read with the table and opened.
                val saved = sheets.saveView.save(session, model, search) ?: return@launch
                model.load(saved.id)
                model.select(saved.id)
                sheets.close()
            }
        },
    ) {
        TableSaveViewEditor(session, sheets.saveView)
    }
}

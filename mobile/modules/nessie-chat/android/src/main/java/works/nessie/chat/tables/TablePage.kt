package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import java.util.Calendar
import java.util.Date
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** The narrow side of a screen this wide is a tablet's. */
private const val TABLET_WIDTH = 600

/** `/knowledge-base/tables/:tableId` and `/projects/:projectId/docs/tables/:tableId`: the table a
 * person spends their time on. A tablet with a page's width for the table itself shows it as a grid; a
 * narrow column of one shows records, as a phone does. */
@Composable
internal fun TablePage(session: PageSession, tableId: String, projectId: String?) {
    val isTablet = LocalConfiguration.current.smallestScreenWidthDp >= TABLET_WIDTH
    BoxWithConstraints(Modifier.fillMaxSize()) {
        TablePageScreen(session, tableId, projectId, isTablet && maxWidth >= NessieSize.readableWidth, maxHeight)
    }
}

/** Under the title, in order: the description, the views, the search and the bar, then the rows or the
 * groups they select. */
@Composable
private fun TablePageScreen(
    session: PageSession, tableId: String, projectId: String?, isWide: Boolean, height: Dp,
) {
    val routeView = session.uri.getQueryParameter("view")
    val model = remember(tableId) { TablePageModel(session, tableId) }
    val sheets = remember(tableId) { TableSheetsState(session, tableId) }
    val scope = rememberCoroutineScope()
    var search by remember(tableId) { mutableStateOf("") }
    /** The number of rows a bulk delete is asking about. */
    var deleting by remember(tableId) { mutableStateOf<Int?>(null) }
    /** The rows picked; null while nothing is being picked. */
    var selection by remember(tableId) { mutableStateOf<TableRowSelection?>(null) }
    /** The delete the toast offers to undo: what it says, and the rows. */
    var undo by remember(tableId) { mutableStateOf<Pair<String, List<String>>?>(null) }
    val rename = remember(tableId) { TableRenameState() }
    val context = LocalContext.current
    val transfers = remember(tableId) { TableTransfersState(session) }
    val live = rememberTableLiveWatch(session, tableId, model.rows) { model.refresh() }

    /** What the grid has to say; the page's own words come first. */
    var said by remember(tableId) { mutableStateOf<NessieToast?>(null) }
    fun say(toast: NessieToast) {
        model.toast = null
        said = toast
    }
    val state = remember(tableId) {
        TableGridState(TableGridModel(session, model, scope, ::say), TableLayoutModel(session, context, model))
    }
    val grid = state.rows
    val failed = { sentence: String -> say(NessieToast(sentence)) }

    LaunchedEffect(model, model.revision, routeView) { model.load(model.viewId ?: routeView) }
    // Other parts, or a refresh, run the query again from the first page.
    LaunchedEffect(model, model.revision, model.detail?.table?.key, model.parts) {
        if (model.detail != null) model.run()
    }
    // Search waits a moment after the last key before the rows are read again.
    LaunchedEffect(search) {
        delay(250)
        if (search != model.parts.search) model.parts = model.parts.copy(search = search)
    }
    // A view, a cleared filter or a question sets the search too; the field shows it.
    LaunchedEffect(model.parts.search) {
        if (model.parts.search != search) search = model.parts.search
    }

    // Other rows show: what was picked no longer says what it named.
    LaunchedEffect(model.parts) {
        selection = null
        grid.startOver()
    }
    LaunchedEffect(grid, model.rows, model.shownColumns.map { it.id }) { grid.read(model.rows) }
    PageBackHandler(session, enabled = grid.editing != null) { grid.cancel() }

    val selected = selection?.count(model.total ?: model.rows.size) ?: 0

    /** Ticked rows go by id and can be undone; every matching row goes in one write by filter. */
    fun deleteSelected(count: Int) {
        val picked = selection ?: return
        selection = null
        scope.launch {
            if (picked is TableRowSelection.Ids) {
                undo = model.deleteTicked(session, picked.ids.toList())
                undo?.let { grid.forget(it.second) }
            } else model.deleteMatching(count)
        }
    }

    /** Above 50 rows a delete asks first; every matching row has a limit of its own. */
    fun askDeleteSelected() {
        when {
            selection == TableRowSelection.All && selected > TableQueryLimit.FILTER_WRITE ->
                model.toast = session.tables("bulk.cannotDeleteAll")
            selected > DELETE_ASKS_ABOVE -> deleting = selected
            else -> deleteSelected(selected)
        }
    }

    fun exportSelected() {
        val target = when (val picked = selection) {
            is TableRowSelection.Ids -> TableExportTarget.Ids(picked.ids.toList())
            TableRowSelection.All ->
                TableExportTarget.Matching(model.parts.filter, model.parts.trimmedSearch, selected)
            null -> return
        }
        transfers.openExport(model, target)
    }

    /** A new empty row, which opens to be filled in: its first cell in the grid, its own page elsewhere. */
    fun addRow() {
        if ((isWide || state.showAsTable) && model.parts.summary == null) return grid.addRow()
        scope.launch {
            val id = model.addRow() ?: return@launch
            session.open(TablesAddress.row(tableId, id, projectId))
        }
    }

    fun askDelete(count: Int) {
        if (count > TableQueryLimit.FILTER_WRITE) {
            model.toast = session.tables("bulk.cannotDeleteAll")
        } else {
            deleting = count
        }
    }

    val detail = model.detail
    val deletable = model.deletable
    /** The page shows the grid, whatever there is to show in it. */
    val isGrid = (isWide || state.showAsTable) && detail != null && detail.table.deletedAt == null
    val showAsTable = if (isWide) null else NessieMenuItem(
        session.tables("page.showAsTable"), icon = NessieIconName.Columns, isSelected = state.showAsTable,
    ) { state.showAsTable = !state.showAsTable }
    val openRow = { id: String -> session.open(TablesAddress.row(tableId, id, projectId)) }
    NessieScreen(
        width = if (isGrid) NessieScreenWidth.Full else NessieScreenWidth.Readable,
        scrolls = !isGrid,
        topBar = {
            PageTopBar(
                detail?.table?.name ?: session.tables("title"),
                leading = NessieBarLeading.Back { session.emit("back") },
                actions = listOf(
                    NessieBarAction(NessieIconName.Sparkles, session.tables("page.ask")) {
                        sheets.show(TableSheet.ASK, model)
                    },
                ),
                overflow = tableMenu(session, model, sheets, deletable.takeIf { selection == null }, ::askDelete) +
                    transferMenu(session, model, transfers, projectId, showAsTable) {
                        selection = TableRowSelection.All
                    } +
                    tablePageMenu(session, model, rename) { scope.launch { copyTableLink(context, session, model) } },
                primary = NessieBarAction(
                    NessieIconName.Plus, session.tables("page.addRow"), enabled = model.canAdd,
                ) { addRow() },
            )
        },
        onRefresh = { model.refresh() },
        toast = model.toast?.let { message ->
            val rows = undo?.takeIf { it.first == message }?.second
            if (rows == null) NessieToast(message) else NessieToast(
                message, actionTitle = session.tables("bulk.undo"),
                onAction = {
                    undo = null
                    scope.launch { model.restoreTicked(session, rows) }
                },
            )
        } ?: said,
        onDismissToast = { if (model.toast != null) model.toast = null else said = null },
    ) {
        val failure = model.failure
        when {
            detail == null && failure != null -> TableOpenFailed(session, projectId, failure, model::refresh)
            detail == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else -> {
                val description = @Composable {
                    if (detail.table.description.isNotEmpty()) {
                        NessiePageMargin {
                            NessieText(
                                detail.table.description, role = NessieTextRole.Label,
                                color = NessieColorRole.InkMuted,
                            )
                        }
                    }
                }
                val bars = @Composable {
                    description()
                    live.agent?.let { name ->
                        NessieNotice(
                            session.tables("query.live.agentLine.before", "name" to name), tone = NessieTone.Accent,
                        ) {
                            NessieLink(
                                session.tables("query.live.agentLine.action"),
                                onClick = { transfers.showHistory = true },
                            )
                        }
                    }
                    TableViewsStrip(session, model)
                    TableSearchRow(session, search, { search = it }) { sheets.show(TableSheet.ASK, model) }
                    TableBar(session, model) { sheets.show(it, model) }
                    if (model.parts.isRefined || model.parts.isNarrowed) {
                        NessiePageMargin {
                            NessieButton(
                                session.tables("transfer.export.theseRows"), onClick = { transfers.openExport(model) },
                                icon = NessieIconName.Download, size = NessieButtonSize.Compact,
                            )
                        }
                    }
                }
                val selectionBar = @Composable {
                    TableSelectionBar(
                        session, selected, detail.access.canEdit, delete = ::askDeleteSelected,
                        export = ::exportSelected, clear = { selection = null },
                    )
                }
                val full = @Composable {
                    if (detail.isFull) {
                        NessieNotice(
                            session.tables(
                                "states.full",
                                "formatted" to TableFormats.count(detail.limits.maxRows.toInt(), session.copy.locale),
                            ),
                            tone = NessieTone.Warning,
                        )
                    }
                }
                val rows = @Composable {
                    TablePageRows(
                        session, model, live.lit, selection, select = { selection = it },
                        retry = { scope.launch { model.run() } },
                        more = { scope.launch { model.more() } },
                        addRow = ::addRow,
                        importRows = { transfers.openImport(detail, projectId) },
                        clearFilter = {
                            model.parts = model.parts.copy(filter = null, search = "")
                            search = ""
                        },
                        openRow = openRow,
                    )
                }
                if (detail.table.deletedAt != null) {
                    description()
                    TableDeleted(session, detail) { scope.launch { model.restore() } }
                } else if (isGrid) {
                    TableGridPage(
                        session, model, state, live.cells, selection, { selection = it }, height, openRow, failed,
                        bars = {
                            bars()
                            full()
                        },
                        selectionBar = selectionBar, rows = rows,
                    )
                } else {
                    bars()
                    if (selection != null && model.parts.summary == null) selectionBar()
                    full()
                    rows()
                    if (model.parts.summary == null && model.rows.isNotEmpty()) {
                        TableFooterTotals(session, model, state.layout, failed)
                    }
                }
            }
        }
    }

    TableGridMenus(session, model, state, sheets, failed)
    TableRenameSheet(session, model, rename)
    if (detail != null) TableSheets(session, model, sheets) { transfers.openExport(model, it) }
    TableSchemaSheets(session, model, sheets, projectId)
    if (detail != null) TableTransferSheets(session, model, transfers, projectId)

    deleting?.let { count ->
        val formatted = "formatted" to session.tableCount(count)
        NessieConfirm(
            isPresented = true,
            title = session.tablesCount("bulk.askTitle", count, formatted),
            confirmTitle = session.tablesCount("bulk.delete", count, formatted),
            cancelTitle = session.tables("bulk.keep"),
            onConfirm = {
                deleting = null
                if (selection == null) scope.launch { model.deleteMatching(count) } else deleteSelected(count)
            },
            onDismiss = { deleting = null },
            message = session.tables("bulk.askBody"),
        )
    }
}

/** The search, and Ask a question beside it. */
@Composable
private fun TableSearchRow(session: PageSession, search: String, change: (String) -> Unit, ask: () -> Unit) {
    NessiePageMargin {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieSearchField(search, change, Modifier.weight(1f), placeholder = session.tables("bar.search"))
            NessieIconButton(
                NessieIconName.Sparkles, session.tables("page.ask"), onClick = ask,
                variant = NessieIconButtonVariant.Tinted,
            )
        }
    }
}

/** The page's menu, for someone who may edit: the rows a filter selects, the columns, the table. */
private fun tableMenu(
    session: PageSession, model: TablePageModel, sheets: TableSheetsState, deletable: Int?,
    askDelete: (Int) -> Unit,
): List<List<NessieMenuItem>> {
    val detail = model.detail ?: return emptyList()
    if (!detail.access.canEdit || detail.table.deletedAt != null) return emptyList()
    val rows = if (deletable == null) emptyList() else listOf(
        NessieMenuItem(
            session.tablesCount("bulk.delete", deletable, "formatted" to session.tableCount(deletable)),
            icon = NessieIconName.Trash, destructive = true,
        ) { askDelete(deletable) },
    )
    fun openFields(mode: TableFieldsMode) {
        sheets.fields.show(mode)
        sheets.show(TableSheet.FIELDS, model)
    }
    val columns = listOf(
        NessieMenuItem(session.tables("header.addColumn"), icon = NessieIconName.Plus) {
            openFields(TableFieldsMode.Add)
        },
        NessieMenuItem(session.tables("header.edit"), icon = NessieIconName.Pencil) {
            openFields(TableFieldsMode.Columns)
        },
    )
    val table = listOf(
        NessieMenuItem(session.tables("page.settings"), icon = NessieIconName.Settings) {
            sheets.show(TableSheet.SETTINGS, model)
        },
        NessieMenuItem(session.tables("page.delete"), icon = NessieIconName.Trash, destructive = true) {
            sheets.askingDeleteTable = true
        },
    )
    return listOf(rows, columns, table).filter { it.isNotEmpty() }
}

/** A selection this large is asked about before it goes. */
private const val DELETE_ASKS_ABOVE = 50

/** Deleted tables, and what a table lost, are kept for this many days. */
private const val TABLE_BIN_DAYS = 30

/** "This table was deleted by … on … . It can be restored until …", with Restore table. */
@Composable
private fun TableDeleted(session: PageSession, detail: TableDetail, restore: () -> Unit) {
    val table = detail.table
    val deleted = parseTime(table.deletedAt ?: table.updatedAt)
    fun day(date: Date) = TableFormats.day(date, session.copy.locale, year = true)
    val until = deleted?.let {
        Calendar.getInstance().apply {
            time = it
            add(Calendar.DAY_OF_YEAR, TABLE_BIN_DAYS)
        }.time
    }
    TableStack {
        NessieText(
            session.tables(
                "deleted.body",
                "name" to session.tablesActorName(table.deletedBy),
                "date" to (deleted?.let(::day) ?: ""),
                "until" to (until?.let(::day) ?: ""),
            ),
        )
        NessieButton(
            session.tables("deleted.restore"), onClick = restore, variant = NessieButtonVariant.Primary,
        )
    }
}

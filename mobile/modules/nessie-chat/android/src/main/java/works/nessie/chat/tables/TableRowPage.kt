package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** `…/tables/:tableId/rows/:rowId`: one row, every column a labelled field in its type's editor.
 * Save sends what changed; a refusal shows under its field. */
@Composable
internal fun TableRowPage(session: PageSession, tableId: String, rowId: String, projectId: String?) {
    val model = remember(tableId, rowId) { TableRowModel(session, tableId, rowId) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(model) { model.load() }
    TableLiveChanges(session, tableId) { model.liveRefresh() }

    val shown = model.phase as? TableRowPhase.Shown
    val canEdit = shown != null && shown.detail.access.canEdit && shown.detail.table.deletedAt == null
    // The first column's value, as the list names the row.
    val title = shown?.detail?.liveColumns?.firstOrNull()?.let { column ->
        session.tableCell(column.style, shown.row.values[column.key] ?: TableCell.Empty)
            .ifEmpty { session.tables("phone.untitled") }
    } ?: session.tables("title")

    NessieScreen(
        topBar = {
            PageTopBar(
                title,
                leading = NessieBarLeading.Back { session.emit("back") },
                overflow = if (!canEdit) emptyList() else listOf(
                    listOf(
                        NessieMenuItem(
                            session.tables("phone.deleteRow"), icon = NessieIconName.Trash, destructive = true,
                        ) { scope.launch { model.delete() } },
                    ),
                ),
                primary = if (!canEdit) null else NessieBarAction(
                    NessieIconName.Check, session.tables("column.save"),
                    enabled = model.edits.isNotEmpty() && !model.busy,
                ) { scope.launch { model.save() } },
            )
        },
        onRefresh = { model.refresh() },
        toast = model.toast?.let { NessieToast(it) },
        onDismissToast = { model.toast = null },
    ) {
        model.problem?.let { sentence -> TableStack { NessieNotice(sentence, tone = NessieTone.Danger) } }

        @Composable
        fun backLink() {
            NessieLink(
                session.tables("title"),
                onClick = { session.open(TablesAddress.table(tableId, projectId)) },
            )
        }

        when (val phase = model.phase) {
            is TableRowPhase.Loading -> NessieSpinner()
            is TableRowPhase.Failed ->
                NessieErrorState(phase.sentence, onRetry = { scope.launch { model.refresh() } })
            is TableRowPhase.Gone ->
                NessieEmptyState(session.tables("phone.rowGone"), icon = NessieIconName.Database) { backLink() }
            is TableRowPhase.Deleted -> NessieEmptyState(
                session.tablesCount("bulk.deleted", 1, "formatted" to session.tableCount(1)),
                icon = NessieIconName.Trash,
            ) {
                NessieButton(
                    session.tables("bulk.undo"), onClick = { scope.launch { model.restore() } },
                    variant = NessieButtonVariant.Primary, isLoading = model.busy,
                )
                backLink()
            }
            is TableRowPhase.Shown -> TableStack {
                model.conflict?.let { sentence ->
                    NessieNotice(sentence, tone = NessieTone.Warning) {
                        NessieLink(
                            session.tables("conflict.useMine"), onClick = { scope.launch { model.useMine() } },
                        )
                    }
                }
                phase.detail.liveColumns.forEach { column ->
                    key(column.id) { TableRowField(session, model, column, phase.row, canEdit) }
                }
            }
        }
    }
}

/** One column of a row as a labelled field, in the editor its type takes. */
@Composable
private fun TableRowField(
    session: PageSession, model: TableRowModel, column: TableColumn, row: TableRow, canEdit: Boolean,
) {
    val style = column.style
    if (!canEdit) {
        NessieFormField(column.name) {
            NessieText(session.tableCell(style, row.values[column.key] ?: TableCell.Empty))
        }
        return
    }
    val text = model.text(column, row)
    val problem = model.problems[column.key]
    val set = { next: String -> model.set(column.key, next) }
    if (style.type == TableColumnType.BOOLEAN) {
        NessieSwitchRow(column.name, text == "true", { set(if (it) "true" else "false") })
        problem?.let { NessieText(it, role = NessieTextRole.Footnote, color = NessieColorRole.Danger) }
        return
    }
    NessieFormField(
        column.name, isRequired = column.isRequired, help = column.description.ifEmpty { null }, error = problem,
    ) {
        TableCellField(session, column, text, set, hasError = problem != null)
    }
}

package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** The sheets over a table that change the table itself: its columns, its settings, and the
 * question asked before it is deleted. */
@Composable
internal fun TableSchemaSheets(
    session: PageSession, model: TablePageModel, sheets: TableSheetsState, projectId: String?,
) {
    val detail = model.detail ?: return
    val scope = rememberCoroutineScope()
    val fields = sheets.fields
    val settings = sheets.settings

    fun settingsSaved() {
        sheets.close()
        model.refresh()
    }

    val converting = fields.converting
    val confirm = if (fields.mode == TableFieldsMode.Columns) null else NessieSheetAction(
        title = when {
            converting != null -> session.tablesCount(
                "column.changeAndEmpty", converting.count, "formatted" to session.tableCount(converting.count),
            )
            fields.editing == null -> session.tables("column.add")
            else -> session.tables("column.save")
        },
        enabled = !fields.busy,
        isLoading = fields.busy,
    ) {
        scope.launch {
            val isDone = fields.editing == null || fields.isDirect
            if (!fields.save()) return@launch
            model.refresh()
            if (isDone) sheets.close() else fields.show(TableFieldsMode.Columns)
        }
    }

    NessieSheet(
        title = when (fields.mode) {
            is TableFieldsMode.Columns -> session.tables("header.edit")
            is TableFieldsMode.Add -> session.tables("column.addTitle")
            is TableFieldsMode.Edit -> session.tables("column.editTitle")
        },
        isPresented = sheets.open == TableSheet.FIELDS,
        onClose = sheets::close,
        size = NessieSheetSize.Large,
        confirm = confirm,
    ) {
        TableFieldsEditor(
            session, fields, detail,
            changed = model::refresh,
            showRows = { ids ->
                model.parts = model.parts.copy(filter = tableRowIdsPredicate(ids))
                sheets.close()
            },
        )
    }

    NessieSheet(
        title = session.tables("settings.title"),
        isPresented = sheets.open == TableSheet.SETTINGS,
        onClose = sheets::close,
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            title = session.tables("column.save"), enabled = settings.canSave, isLoading = settings.busy,
        ) {
            scope.launch { if (settings.save(detail.table, widenConfirmed = false)) settingsSaved() }
        },
    ) {
        TableSettingsForm(session, settings, detail, ::settingsSaved)
    }

    val table = detail.table
    val values = arrayOf<Pair<String, Any?>>(
        "name" to table.name, "formatted" to session.tableCount(table.rowCount),
    )
    val question = if (table.rowCount == 0) {
        session.tables("delete.questionEmpty", *values)
    } else {
        session.tablesCount("delete.question", table.rowCount, *values)
    }
    NessieConfirm(
        isPresented = sheets.askingDeleteTable,
        title = session.tables("page.delete"),
        confirmTitle = session.tables("page.delete"),
        cancelTitle = session.tables("query.saveView.cancel"),
        onConfirm = {
            sheets.askingDeleteTable = false
            scope.launch {
                try {
                    session.deleteTable(table.id)
                    session.open(TablesAddress.list(projectId))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    model.toast = session.tablesFailure(error)
                }
            }
        },
        onDismiss = { sheets.askingDeleteTable = false },
        message = question + " " + session.tables("delete.restorable"),
    )
}

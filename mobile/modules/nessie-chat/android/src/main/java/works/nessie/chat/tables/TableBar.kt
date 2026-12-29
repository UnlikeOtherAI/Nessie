package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Filter, Sort, Columns and Summarise as chips, and Save as a view while something is set
 * (`TableBar`). On a phone Columns and Summarise are chips too, each opening its own sheet. */
@Composable
internal fun TableBar(session: PageSession, model: TablePageModel, open: (TableSheet) -> Unit) {
    val parts = model.parts
    val conditions = parts.conditionCount
    NessieChipStrip {
        NessieChip(
            if (conditions > 0) session.tables("bar.filterCount", "count" to conditions)
            else session.tables("bar.filter"),
            icon = NessieIconName.Filter, isSelected = conditions > 0, onClick = { open(TableSheet.FILTER) },
        )
        NessieChip(
            session.tables("bar.sort"), icon = NessieIconName.ArrowDownWideNarrow,
            isSelected = parts.order.isNotEmpty(), onClick = { open(TableSheet.SORT) },
        )
        NessieChip(
            session.tables("bar.columns"), icon = NessieIconName.Columns,
            isSelected = parts.hidden.isNotEmpty(), onClick = { open(TableSheet.COLUMNS) },
        )
        NessieChip(
            session.tables("bar.summarise"), icon = NessieIconName.PieChart,
            isSelected = parts.summary != null, onClick = { open(TableSheet.SUMMARISE) },
        )
        if (tableOffersSaveView(parts, model.selectedView)) {
            NessieChip(
                session.tables("bar.saveView"), icon = NessieIconName.Bookmark,
                onClick = { open(TableSheet.SAVE_VIEW) },
            )
        }
    }
}

private const val ALL_ROWS = "all"

/** Views: All rows, then each saved view, as the shared tab strip. The open view's menu renames it,
 * keeps what the bar now shows in it, or deletes it (`TableViewsStrip`). */
@Composable
internal fun TableViewsStrip(session: PageSession, model: TablePageModel, search: String) {
    val actions = rememberActions()
    var renaming by remember(model.viewId) { mutableStateOf<TableView?>(null) }
    var name by remember(model.viewId) { mutableStateOf("") }
    var askingDelete by remember(model.viewId) { mutableStateOf(false) }

    val views = model.detail?.orderedViews ?: emptyList()
    val selected = model.selectedView
    // The bar differs from the open view: Update with what is showing has something to keep.
    val changed = selected != null && !tablePartsMatch(model.parts.copy(search = search), tablePartsFromView(selected))
    val busy = actions.busy != null

    fun report(error: Exception): String = session.tablesFailure(error).also { model.toast = it }

    fun rename() {
        val view = renaming ?: return
        if (view.id != model.viewId) return
        actions.submitRecovering("rename-view", ::report) {
            session.updateTableView(model.tableId, view.id, JSONObject().put("name", name.trim()))
            renaming = null
            model.load(model.viewId)
        }
    }

    // "Update with what is showing": the view's query and hidden columns, from the bar as it is now.
    fun keep(view: TableView) {
        val detail = model.detail ?: return
        if (view.id != model.viewId) return
        val parts = model.parts
        actions.submitRecovering("update-view", ::report) {
            val query = tableViewQuery(detail.table.key, parts, search)
            val widths = JSONObject()
            view.layout.widths.forEach { (key, value) -> widths.put(key, value) }
            val footer = JSONObject()
            view.layout.footer.forEach { (key, value) -> footer.put(key, value) }
            val layout = JSONObject().put("hiddenColumns", JSONArray(parts.hidden))
                .put("widths", widths).put("footer", footer)
            val body = JSONObject().put("query", query.wire()).put("layout", layout)
            session.updateTableView(model.tableId, view.id, body)
            model.load(model.viewId)
        }
    }

    // Deleting a view keeps the rows; only this way of showing them goes. All rows shows next.
    fun delete(view: TableView) {
        if (view.id != model.viewId) return
        actions.submitRecovering("delete-view", ::report) {
            session.deleteTableView(model.tableId, view.id)
            if (view.id == model.viewId) model.select(null)
            model.load(model.viewId)
        }
    }

    Row {
        NessieTabStrip(
            model.viewId ?: ALL_ROWS,
            onChange = { model.select(if (it == ALL_ROWS) null else it) },
            tabs = listOf(NessieTab(ALL_ROWS, session.tables("views.all"))) + views.map { NessieTab(it.id, it.name) },
            modifier = Modifier.weight(1f),
        )
        if (selected != null) {
            NessieMoreButton(
                listOf(
                    listOf(
                        NessieMenuItem(session.tables("views.rename")) {
                            name = selected.name
                            renaming = selected
                        },
                        NessieMenuItem(session.tables("views.update"), enabled = changed && !busy) { keep(selected) },
                        NessieMenuItem(session.tables("views.delete"), destructive = true) { askingDelete = true },
                    ),
                ),
            )
        }
    }

    NessieSheet(
        title = session.tables("views.renameTitle"),
        isPresented = renaming != null,
        onClose = { renaming = null },
        confirm = NessieSheetAction(
            title = session.tables("views.renameConfirm"), enabled = name.trim().isNotEmpty() && !busy,
            isLoading = actions.busy == "rename-view",
        ) { rename() },
    ) {
        NessiePageMargin {
            NessieFormField(session.tables("views.name"), isRequired = true) {
                NessieTextField(name, { name = it }, session.tables("views.name"))
            }
        }
    }

    NessieConfirm(
        isPresented = askingDelete,
        title = session.tables("views.deleteTitle", "name" to (selected?.name ?: "")),
        confirmTitle = session.tables("views.deleteConfirm"),
        cancelTitle = session.tables("query.saveView.cancel"),
        onConfirm = {
            askingDelete = false
            selected?.let(::delete)
        },
        onDismiss = { askingDelete = false },
        message = session.tables("views.deleteBody"),
    )
}

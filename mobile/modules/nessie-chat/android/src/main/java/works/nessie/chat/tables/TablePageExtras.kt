package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

// Copy link, Rename table, and the page that could not be opened.

internal class TableRenameState {
    var isPresented by mutableStateOf(false)
    var name by mutableStateOf("")
}

/** Copy link for anyone who can read the table; Rename table for someone who may edit it. */
internal fun tablePageMenu(
    session: PageSession, model: TablePageModel, rename: TableRenameState, copyLink: () -> Unit,
): List<List<NessieMenuItem>> {
    val detail = model.detail ?: return emptyList()
    if (detail.table.deletedAt != null) return emptyList()
    val items = mutableListOf(
        NessieMenuItem(session.tables("page.copyLink"), icon = NessieIconName.Link, onClick = copyLink),
    )
    if (detail.access.canEdit) {
        items += NessieMenuItem(session.tables("page.rename"), icon = NessieIconName.Pencil) {
            rename.name = detail.table.name
            rename.isPresented = true
        }
    }
    return listOf(items)
}

/** The address the web would have in its bar: this table, on the view that is open. */
internal fun copyTableLink(context: Context, session: PageSession, model: TablePageModel, projectId: String?) {
    val link = session.route.adminOrigin.trimEnd('/') + TablesAddress.table(model.tableId, projectId, model.viewId)
    copyText(context, session.tables("page.copyLink"), link)
    model.toast = session.tables("page.linkCopied")
}

@Composable
internal fun TableRenameSheet(session: PageSession, model: TablePageModel, rename: TableRenameState) {
    val scope = rememberCoroutineScope()
    val trimmed = rename.name.trim()
    NessieSheet(
        title = session.tables("page.rename"),
        isPresented = rename.isPresented,
        onClose = { rename.isPresented = false },
        confirm = NessieSheetAction(session.tables("column.save"), enabled = trimmed.isNotEmpty()) {
            scope.launch {
                try {
                    session.updateTable(model.tableId, trimmed.take(200), null)
                    model.refresh()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    model.toast = session.tablesFailure(error)
                }
                rename.isPresented = false
            }
        },
    ) {
        NessiePageMargin {
            NessieTextField(rename.name, { rename.name = it }, session.tables("page.rename"))
        }
    }
}

@Composable
internal fun TableOpenFailed(
    session: PageSession, projectId: String?, sentence: String, retry: () -> Unit,
) {
    NessieErrorState(sentence, title = session.tables("page.openFailed.title"), onRetry = retry)
    NessiePageMargin {
        NessieLink(
            session.tables("page.openFailed.back"), onClick = { session.open(TablesAddress.list(projectId)) },
        )
    }
}

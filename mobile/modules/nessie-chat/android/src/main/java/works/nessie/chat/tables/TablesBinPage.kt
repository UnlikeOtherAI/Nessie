package works.nessie.chat

import androidx.compose.runtime.*
import java.util.Calendar
import java.util.Date
import works.nessie.ui.*

private data class TablesBinContent(val tables: List<TableItem>, val canEmpty: Boolean)

/** The two questions before everything in the bin is deleted for good. */
private enum class TablesEmptying { FIRST, SECOND }

/** Recently deleted: every deleted table, who deleted it and when, until when it can be restored,
 * and Restore. Organisation owners and admins can also delete them all for good, which is asked
 * twice because nothing undoes it. */
@Composable
internal fun TablesBinPage(session: PageSession, projectId: String?) {
    val actions = rememberActions()
    var asking by remember { mutableStateOf<TablesEmptying?>(null) }
    val (read, problem) = tablesRead(session, "tables-bin", actions.version) {
        val roles = session.get("/api/auth/me").obj("user").optJSONArray("roleIds")
        val admin = roles != null && (0 until roles.length()).any {
            roles.optString(it) == "owner" || roles.optString(it) == "admin"
        }
        TablesBinContent(session.tableBin().deletedTables, canEmpty = admin)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(session.tables("bin.title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
    ) {
        if (projectId != null) ProjectSectionTabs(session, projectId, ProjectTab.Docs)
        val content = read.value
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        when {
            content == null && problem != null -> NessieErrorState(problem, onRetry = actions::refresh)
            content == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            content.tables.isEmpty() ->
                NessieEmptyState(session.tables("bin.nothing"), icon = NessieIconName.Trash)
            else -> {
                content.tables.forEach { table ->
                    TablesBinRow(session, table, actions.busy) {
                        actions.submitRecovering("restore-" + table.id, session::tablesFailure) {
                            session.restoreTable(table.id)
                            actions.refresh()
                        }
                    }
                }
                if (content.canEmpty) {
                    NessiePageMargin {
                        NessieButton(
                            session.tables("bin.emptyAll"), onClick = { asking = TablesEmptying.FIRST },
                            variant = NessieButtonVariant.Secondary, destructive = true,
                            isLoading = actions.busy == "empty-bin",
                        )
                    }
                }
            }
        }
    }

    val count = read.value?.tables?.size ?: 0
    NessieConfirm(
        isPresented = asking == TablesEmptying.FIRST,
        title = session.tablesCount("bin.emptyFirst", count, "count" to count),
        confirmTitle = session.tables("bin.emptyContinue"),
        cancelTitle = session.tables("query.saveView.cancel"),
        onConfirm = { asking = TablesEmptying.SECOND },
        onDismiss = { if (asking == TablesEmptying.FIRST) asking = null },
    )
    NessieConfirm(
        isPresented = asking == TablesEmptying.SECOND,
        title = session.tables("bin.emptySecond"),
        confirmTitle = session.tables("bin.emptyConfirm"),
        cancelTitle = session.tables("query.saveView.cancel"),
        onConfirm = {
            asking = null
            actions.submitRecovering("empty-bin", session::tablesFailure) {
                session.emptyTableBin()
                actions.refresh()
            }
        },
        onDismiss = { asking = null },
    )
}

@Composable
private fun TablesBinRow(session: PageSession, table: TableItem, busy: String?, restore: () -> Unit) {
    val deleted = parseTime(table.deletedAt ?: table.updatedAt)
    fun day(date: Date) = TableFormats.day(date, session.copy.locale, year = true)
    // Deleted tables are kept for 30 days.
    val until = deleted?.let {
        Calendar.getInstance().apply {
            time = it
            add(Calendar.DAY_OF_YEAR, 30)
        }.time
    }
    NessieSection {
        NessieListRow(
            table.name,
            subtitle = session.tables(
                "bin.deletedLine",
                "name" to session.tablesActorName(table.deletedBy),
                "date" to (deleted?.let(::day) ?: ""),
                "until" to (until?.let(::day) ?: ""),
            ),
            subtitleLines = 3,
        )
        NessiePageMargin {
            NessieButton(
                session.tables("bin.restore"), onClick = restore, variant = NessieButtonVariant.Secondary,
                isLoading = busy == "restore-" + table.id, enabled = busy == null,
            )
        }
    }
}

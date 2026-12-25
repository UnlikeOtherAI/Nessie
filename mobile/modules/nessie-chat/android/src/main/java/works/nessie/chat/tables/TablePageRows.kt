package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/** The rows a table's page shows under its bar: records page by page, or a summary's groups. */
@Composable
internal fun TablePageRows(
    session: PageSession,
    model: TablePageModel,
    /** The rows someone else just changed. */
    lit: Set<String>,
    /** The rows picked; null while nothing is being picked. */
    selection: TableRowSelection?,
    select: (TableRowSelection) -> Unit,
    retry: () -> Unit,
    more: () -> Unit,
    addRow: () -> Unit,
    importRows: () -> Unit,
    clearFilter: () -> Unit,
    openRow: (String) -> Unit,
) {
    val failure = model.rowsFailure
    val summary = model.parts.summary
    val hasContent = model.rows.isNotEmpty() || model.groups.isNotEmpty()
    if (failure != null) {
        NessieErrorState(
            failure, title = session.tables("states.couldNotLoad.title"),
            layout = if (hasContent) NessieStateLayout.Inline else NessieStateLayout.Page, onRetry = retry,
        )
    }
    when {
        failure != null && !hasContent -> Unit
        model.rowsLoading && !hasContent -> NessieSpinner()
        summary != null -> TableSummaryRows(session, model, summary)
        model.rows.isEmpty() -> TableNoRows(session, model, addRow, importRows, clearFilter)
        else -> {
            if (selection != null) {
                NessieChoiceRow(
                    session.tables("selection.all"), selection == TableRowSelection.All,
                    {
                        select(
                            if (selection == TableRowSelection.All) TableRowSelection.Ids(emptySet())
                            else TableRowSelection.All,
                        )
                    },
                    kind = NessieChoiceKind.Multiple,
                )
            }
            model.rows.forEach { row ->
                if (selection == null) TableRowCard(session, model, row, row.id in lit, openRow)
                else TableRowChoice(session, model, row, selection.contains(row.id)) {
                    select(selection.toggled(row.id, model.rows.map { it.id }))
                }
            }
            NessieLoadMore(model.paging, onClick = more)
            NessiePageMargin {
                NessieText(
                    tableCountLine(session, model), role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
                )
            }
        }
    }
}

/** "312 of 4,340 rows", "4,340 rows", or "14 groups" while a summary shows. */
internal fun tableCountLine(session: PageSession, model: TablePageModel): String {
    val all = model.detail?.table?.rowCount ?: 0
    val shown = model.total
    if (model.parts.summary != null && shown != null) {
        return session.tablesCount("bar.groups", shown, "formatted" to session.tableCount(shown))
    }
    if (model.parts.isNarrowed && shown != null) {
        return session.tablesCount(
            "bar.rowsOf", all, "formatted" to session.tableCount(all), "shown" to session.tableCount(shown),
        )
    }
    return session.tablesCount("bar.rows", all, "formatted" to session.tableCount(all))
}

/** A record on a phone: the first column leads, the next three follow; the row opens every field. */
@Composable
private fun TableRowCard(
    session: PageSession, model: TablePageModel, row: TableRow, isLit: Boolean, openRow: (String) -> Unit,
) {
    val columns = model.shownColumns
    fun text(column: TableColumn) = session.tableCell(column.style, row.values[column.key] ?: TableCell.Empty)
    val first = columns.firstOrNull()?.let { text(it) } ?: ""
    val cells = columns.drop(1).take(3).mapNotNull { column ->
        val value = text(column)
        if (value.isEmpty()) null else NessieDataCell(column.name, value)
    }
    NessieDataRow(
        first.ifEmpty { session.tables("phone.untitled") },
        modifier = if (!isLit) Modifier
        else Modifier.background(NessieTheme.palette.accentSoft, RoundedCornerShape(NessieRadius.lg)),
        cells = cells, onClick = { openRow(row.id) },
    )
}

/** A record while picking: the same words, ticked or not. */
@Composable
private fun TableRowChoice(
    session: PageSession, model: TablePageModel, row: TableRow, isSelected: Boolean, toggle: () -> Unit,
) {
    val columns = model.shownColumns
    fun text(column: TableColumn) = session.tableCell(column.style, row.values[column.key] ?: TableCell.Empty)
    val first = columns.firstOrNull()?.let { text(it) } ?: ""
    val rest = columns.drop(1).take(3).map { text(it) }.filter { it.isNotEmpty() }
    NessieChoiceRow(
        first.ifEmpty { session.tables("phone.untitled") }, isSelected, toggle,
        detail = rest.joinToString(" · "), kind = NessieChoiceKind.Multiple,
    )
}

/** The rows a filter or a search match: none. Or no rows at all, and the way to add the first. */
@Composable
private fun TableNoRows(
    session: PageSession, model: TablePageModel, addRow: () -> Unit, importRows: () -> Unit, clearFilter: () -> Unit,
) {
    if (model.parts.isNarrowed) {
        NessieEmptyState(session.tables("states.noMatch.title"), icon = NessieIconName.Database) {
            NessieButton(
                session.tables("states.clearFilter"), onClick = clearFilter, variant = NessieButtonVariant.Secondary,
            )
        }
        return
    }
    NessieEmptyState(
        session.tables("states.noRows.title"), message = session.tables("states.noRows.body"),
        icon = NessieIconName.Database,
    ) {
        if (model.canAdd) {
            NessieButton(session.tables("states.addRow"), onClick = addRow, variant = NessieButtonVariant.Primary)
            NessieButton(session.tables("states.importRows"), onClick = importRows, icon = NessieIconName.Upload)
        }
    }
}

/** A summary: "Showing a summary. Show the rows", then one record per group. */
@Composable
private fun TableSummaryRows(session: PageSession, model: TablePageModel, summary: TableSummaryParts) {
    val named = session.tablesNamedGroups(summary, model.fields)
    NessieNotice(session.tables("summary.line.before"), tone = NessieTone.Accent) {
        NessieLink(session.tables("summary.line.action"), onClick = model::showRows)
    }
    if (model.total == TableQueryLimit.TAKE) {
        NessiePageMargin {
            NessieText(
                session.tablesCount(
                    "summary.truncated", TableQueryLimit.TAKE,
                    "formatted" to session.tableCount(TableQueryLimit.TAKE),
                ),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
            )
        }
    }
    // A group's value as the column reads it, or as written when the column is gone.
    fun text(cell: TableCell, key: String): String =
        model.fields[key]?.let { session.tableCell(it.style, cell) } ?: tableCellText(cell)
    model.groups.forEach { group ->
        val leading = named.firstOrNull()
        val title = leading?.let { item -> group[item.group.id]?.let { text(it, item.field) } } ?: ""
        val dimensions = named.drop(1).mapNotNull { item ->
            group[item.group.id]?.let { NessieDataCell(item.name, text(it, item.field)) }
        }
        val figures = summary.metrics.mapNotNull { metric ->
            group[metric.id]?.let {
                NessieDataCell(session.tablesMetricName(metric, model.fields), tableCellText(it))
            }
        }
        NessieDataRow(title.ifEmpty { "—" }, cells = dimensions + figures, onClick = {
            openTableGroup(model, summary, group)
        })
    }
}

/** The rows of one group, under the filter that already holds. */
private fun openTableGroup(model: TablePageModel, summary: TableSummaryParts, group: Map<String, TableCell>) {
    val instants = model.fields.values.filter { it.style.type == TableColumnType.INSTANT }.map { it.key }.toSet()
    val filter = tableGroupFilter(model.parts.filter, summary.dimensions, group, instants) ?: return
    model.showRows()
    model.parts = model.parts.copy(filter = filter)
}

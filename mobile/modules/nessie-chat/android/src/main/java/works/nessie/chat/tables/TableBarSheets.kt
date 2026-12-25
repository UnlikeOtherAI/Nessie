package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import works.nessie.ui.*

// The inside of the bar's sheets over a table: Sort, Columns and Summarise, and
// Save as a view. Each edits its draft; the sheet's Apply puts the draft back.

/** A sheet's fields, one under another inside the page margin. */
@Composable
internal fun TableStack(content: @Composable ColumnScope.() -> Unit) {
    NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12), content = content)
    }
}

/** Up to three sorts, each a column and its direction in words for its type (`SortEditor`). */
@Composable
internal fun TableSortEditor(session: PageSession, draft: TableSortDraft, options: List<TableSortOption>) {
    TableStack {
        if (draft.order.isEmpty()) {
            NessieText(session.tables("query.sort.none"), color = NessieColorRole.InkMuted)
        }
        draft.order.forEachIndexed { index, current ->
            val words = tablesSortWords(options.firstOrNull { it.key == current.field }?.type)
            NessieFormField(session.tables("query.sort.column")) {
                NessieSelect(
                    session.tables("query.sort.column"), current.field,
                    onChange = { draft.replace(index, current.copy(field = it)) },
                    options = options.map { NessieOption(it.key, it.name) },
                )
            }
            NessieFormField(session.tables("query.sort.direction")) {
                NessieSelect(
                    session.tables("query.sort.direction"), current.direction,
                    onChange = { draft.replace(index, current.copy(direction = it)) },
                    options = listOf(
                        NessieOption("asc", session.tablesWord("query.sort.dir.", words + "_asc")),
                        NessieOption("desc", session.tablesWord("query.sort.dir.", words + "_desc")),
                    ),
                )
            }
            NessieLink(
                session.tables("query.sort.remove"), onClick = { draft.remove(index) },
                icon = NessieIconName.Trash, destructive = true,
            )
        }
        if (draft.order.size < TableQueryLimit.SORTS) {
            NessieButton(
                session.tables("query.sort.add"), onClick = { draft.add(options) },
                icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted,
            )
        }
    }
}

/** A checklist to show and hide columns, with Show all; the last column shown stays (`ColumnsEditor`). */
@Composable
internal fun TableColumnsEditor(session: PageSession, draft: TableColumnsDraft, columns: List<TableColumn>) {
    val shown = columns.count { it.key !in draft.hidden }
    TableStack {
        if (draft.hidden.isNotEmpty()) {
            NessieLink(session.tables("query.columns.showAll"), onClick = { draft.hidden = emptyList() })
        }
    }
    NessieSection(title = session.tables("query.columns.label")) {
        columns.forEach { column ->
            NessieChoiceRow(
                column.name, isSelected = column.key !in draft.hidden,
                onClick = { draft.toggle(column.key, shown) }, kind = NessieChoiceKind.Multiple,
            )
        }
    }
}

/** Summarise: group by one to three columns and show a measure for each group (`SummariseEditor`). */
@Composable
internal fun TableSummariseEditor(
    session: PageSession, draft: TableSummariseDraft, choices: List<TableQueryField>, showRows: () -> Unit,
) {
    TableStack {
        if (draft.drawable) {
            TableGroupEditors(session, draft, choices)
            TableMeasureEditors(session, draft, choices)
        } else {
            NessieText(session.tables("query.summarise.undrawable"), color = NessieColorRole.InkMuted)
            NessieButton(
                session.tables("query.summarise.showRows"), onClick = showRows,
                variant = NessieButtonVariant.Secondary,
            )
        }
    }
}

@Composable
private fun TableGroupEditors(session: PageSession, draft: TableSummariseDraft, choices: List<TableQueryField>) {
    fun isTime(key: String) = choices.firstOrNull { it.key == key }?.style?.type?.isTime == true
    fun replace(index: Int, next: TableGroupPick) {
        draft.groups = draft.groups.mapIndexed { at, held -> if (at == index) next else held }
    }
    NessieText(session.tables("query.summarise.groupBy"), role = NessieTextRole.LabelStrong)
    if (draft.groups.isEmpty()) {
        NessieText(session.tables("query.summarise.noGroups"), color = NessieColorRole.InkSubtle)
    }
    draft.groups.forEachIndexed { index, group ->
        NessieFormField(session.tables("query.summarise.groupColumn")) {
            NessieSelect(
                session.tables("query.summarise.groupColumn"), group.field,
                // A date groups by month until another grain is picked.
                onChange = { replace(index, TableGroupPick(it, if (isTime(it)) "month" else null)) },
                options = choices.map { NessieOption(it.key, it.name) },
            )
        }
        if (isTime(group.field)) {
            NessieFormField(session.tables("query.summarise.grainLabel")) {
                NessieSelect(
                    session.tables("query.summarise.grainLabel"), group.grain ?: "month",
                    onChange = { replace(index, group.copy(grain = it)) },
                    options = listOf("day", "week", "month", "year").map {
                        NessieOption(it, session.tablesWord("query.summarise.grain.", it))
                    },
                )
            }
        }
        NessieLink(
            session.tables("query.summarise.removeGroup"),
            onClick = { draft.groups = draft.groups.filterIndexed { at, _ -> at != index } },
            icon = NessieIconName.Trash, destructive = true,
        )
    }
    if (draft.groups.size < TableQueryLimit.GROUPS) {
        NessieButton(
            session.tables("query.summarise.addGroup"),
            onClick = {
                val fresh = choices.firstOrNull { field -> draft.groups.none { it.field == field.key } }
                if (fresh != null) {
                    draft.groups = draft.groups +
                        TableGroupPick(fresh.key, if (isTime(fresh.key)) "month" else null)
                }
            },
            icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted,
        )
    }
}

@Composable
private fun TableMeasureEditors(session: PageSession, draft: TableSummariseDraft, choices: List<TableQueryField>) {
    // The columns a measure can be taken of.
    fun columns(operation: TableMeasureOperation) =
        choices.filter { operation in TableMeasureOperation.offered(it.style.type) }
    fun replace(index: Int, next: TableMeasure) {
        draft.measures = draft.measures.mapIndexed { at, held -> if (at == index) next else held }
    }
    // A measure of another kind keeps its column when that column offers the kind.
    fun measureWith(operation: TableMeasureOperation, like: TableMeasure): TableMeasure {
        if (operation == TableMeasureOperation.COUNT) return TableMeasure(operation, null)
        val offered = columns(operation)
        val kept = if (offered.any { it.key == like.field }) like.field else offered.firstOrNull()?.key
        return TableMeasure(operation, kept)
    }
    val offeredKinds = TableMeasureOperation.entries.filter {
        it == TableMeasureOperation.COUNT || columns(it).isNotEmpty()
    }
    NessieText(session.tables("query.summarise.showFor"), role = NessieTextRole.LabelStrong)
    draft.measures.forEachIndexed { index, measure ->
        NessieFormField(session.tables("query.summarise.measureLabel")) {
            NessieSelect(
                session.tables("query.summarise.measureLabel"), measure.operation,
                onChange = { replace(index, measureWith(it, measure)) },
                options = offeredKinds.map {
                    NessieOption(it, session.tablesWord("query.summarise.option.", it.wire))
                },
            )
        }
        if (measure.operation != TableMeasureOperation.COUNT) {
            NessieFormField(session.tables("query.summarise.measureColumn")) {
                NessieSelect(
                    session.tables("query.summarise.measureColumn"), measure.field,
                    onChange = { replace(index, measure.copy(field = it)) },
                    options = columns(measure.operation).map { NessieOption(it.key, it.name) },
                )
            }
        }
        NessieLink(
            session.tables("query.summarise.removeMeasure"),
            onClick = { draft.measures = draft.measures.filterIndexed { at, _ -> at != index } },
            icon = NessieIconName.Trash, destructive = true,
        )
    }
    NessieButton(
        session.tables("query.summarise.addMeasure"),
        onClick = { draft.measures = draft.measures + TableMeasure(TableMeasureOperation.COUNT, null) },
        icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted,
    )
}

/** The name a view is saved under, with the reason the server refused it under the field. */
@Composable
internal fun TableSaveViewEditor(session: PageSession, draft: TableSaveViewDraft) {
    TableStack {
        NessieText(session.tables("query.saveView.body"), color = NessieColorRole.InkMuted)
        NessieFormField(session.tables("query.saveView.name"), isRequired = true, error = draft.problem) {
            NessieTextField(
                draft.name, { draft.name = it }, session.tables("query.saveView.name"),
                hasError = draft.problem != null,
            )
        }
    }
}

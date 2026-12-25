package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException

// What the bar's sheets hold while they are open (`SortEditor`, `ColumnsEditor`,
// `SummariseEditor` and `SaveViewForm` on the web). A draft is a copy of what it
// changes; the sheet's Apply puts it back.

/** Something rows or groups can be sorted by: a column, or a summary's group or measure. */
internal data class TableSortOption(val key: String, val name: String, val type: TableColumnType?)

/** What Sort offers: the columns while rows show; while a summary shows, its groups and measures. */
internal fun PageSession.tablesSortOptions(model: TablePageModel): List<TableSortOption> {
    val summary = model.parts.summary
        ?: return model.pickable.map { TableSortOption(it.key, it.name, it.style.type) }
    val groups = tablesNamedGroups(summary, model.fields).map {
        TableSortOption(it.group.id, it.name, model.fields[it.field]?.style?.type)
    }
    val metrics = summary.metrics.map {
        TableSortOption(it.id, tablesMetricName(it, model.fields), TableColumnType.DECIMAL)
    }
    return groups + metrics
}

/** Up to three sorts, each a column and its direction. */
internal class TableSortDraft {
    var order by mutableStateOf<List<TableOrder>>(emptyList())

    /** Adds a sort on the first column no sort names yet. */
    fun add(options: List<TableSortOption>) {
        if (order.size >= TableQueryLimit.SORTS) return
        val next = options.firstOrNull { option -> order.none { it.field == option.key } } ?: return
        order = order + TableOrder(next.key, "asc")
    }

    fun replace(index: Int, next: TableOrder) {
        order = order.mapIndexed { at, held -> if (at == index) next else held }
    }

    fun remove(index: Int) {
        order = order.filterIndexed { at, _ -> at != index }
    }
}

/** The columns hidden from the list; the last one shown stays. */
internal class TableColumnsDraft {
    var hidden by mutableStateOf<List<String>>(emptyList())

    fun toggle(key: String, shown: Int) {
        if (key in hidden) hidden = hidden - key
        else if (shown > 1) hidden = hidden + key
    }
}

/** A column to group rows by, and by what grain when it is a date. */
internal data class TableGroupPick(val field: String, val grain: String?)

private val numberOfRowsMeasure = TableMeasure(TableMeasureOperation.COUNT, null)

/** Summarise: group by one to three columns and show a measure for each group. */
internal class TableSummariseDraft {
    /** False while the summary on show cannot be drawn; the sheet then offers the rows. */
    var drawable by mutableStateOf(true)
    var groups by mutableStateOf<List<TableGroupPick>>(emptyList())
    var measures by mutableStateOf(listOf(numberOfRowsMeasure))

    /** Starts from the summary on show, or from Number of rows when there is none. */
    fun load(summary: TableSummaryParts?) {
        val held = tableMeasures(summary)
        if (held == null) {
            drawable = false
            groups = emptyList()
            return
        }
        drawable = true
        groups = held.first.map { TableGroupPick(it.first, it.second) }
        measures = held.second.ifEmpty { listOf(numberOfRowsMeasure) }
    }

    /** The parts with this summary in place of the old one. A summary that cannot be drawn shows
     * the rows instead. A sort still names something when it names a group, a measure, or, for the
     * rows, a column; the others go. */
    fun applied(parts: TableQueryParts, liveKeys: List<String>): TableQueryParts {
        val held = if (drawable) tableSummaryParts(groups.map { it.field to it.grain }, measures) else null
        val available = held?.let { summary -> summary.dimensions.map { it.id } + summary.metrics.map { it.id } }
        return parts.copy(summary = held, order = tableKeptOrder(parts.order, available ?: liveKeys))
    }
}

/** Name this view, for example To research. It keeps this filter for you and your team. */
internal class TableSaveViewDraft {
    var name by mutableStateOf("")
    var problem by mutableStateOf<String?>(null)
    var saving by mutableStateOf(false)
        private set

    fun prepare(current: String?) {
        name = current ?: ""
        problem = null
    }

    /** Saves what the bar shows, without its search: a search is a lookup, not something to keep.
     * Answers the view when it was saved. */
    suspend fun save(session: PageSession, model: TablePageModel): TableView? {
        val detail = model.detail ?: return null
        val trimmed = name.trim()
        problem = if (trimmed.isEmpty()) session.tables("query.saveView.needsName") else null
        if (problem != null || saving) return null
        saving = true
        val document = tableQueryDocument(detail.table.key, model.parts.copy(search = ""), model.liveKeys)
        val layout = TableViewLayout(hiddenColumns = model.parts.hidden, widths = emptyMap(), footer = emptyMap())
        return try {
            session.saveTableView(model.tableId, trimmed, document, layout)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
            null
        } finally {
            saving = false
        }
    }
}

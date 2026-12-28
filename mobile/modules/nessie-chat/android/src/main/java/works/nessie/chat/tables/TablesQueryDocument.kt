package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

// The query document the list runs, built from what the bar has set
// (`query-state.ts` on the web), and decoded from what a saved view or a
// drafted question holds.

/** The limits the bar keeps to. */
internal object TableQueryLimit {
    /** Rows a person's list reads at a time. */
    const val PAGE_ROWS = 200
    /** The most rows or groups one document asks for. */
    const val TAKE = 1000
    const val SORTS = 3
    const val GROUPS = 3
    const val SEARCH_LENGTH = 200
    const val PREDICATE_NODES = 64
    const val DOCUMENT_BYTES = 32 * 1024
    /** The most rows one write by filter may change (`maxRowsPerFilterWrite`). */
    const val FILTER_WRITE = 50_000
}

internal fun List<TableOrder>.orderWire(): JSONArray = JSONArray(map { it.wire() })

internal fun JSONArray.orders(): List<TableOrder> = requiredObjects().map(TableOrder::of)

/** A page of records (`TableRecordsQuerySchema`). */
internal data class TableRecordsQuery(
    val from: String,
    /** Default: every live column, in order. */
    val select: List<String>? = null,
    val filter: TablePredicate? = null,
    /** Rows where any live text column contains this, whatever the capitals. */
    val search: String? = null,
    /** Default: creation order. The row id is always appended, so ordering is total. */
    val order: List<TableOrder> = emptyList(),
    val take: Int,
    /** From the previous page; valid only with the same query. */
    val cursor: String? = null,
) {
    fun wire(): JSONObject {
        val wire = JSONObject().put("version", "0").put("mode", "records").put("from", from).put("take", take)
        select?.let { wire.put("select", JSONArray(it)) }
        filter?.let { wire.put("where", it.wire()) }
        search?.let { wire.put("search", it) }
        if (order.isNotEmpty()) wire.put("order", order.orderWire())
        cursor?.let { wire.put("cursor", it) }
        return wire
    }

    companion object {
        fun of(wire: JSONObject) = TableRecordsQuery(
            from = wire.requiredString("from"),
            select = wire.optionalArray("select")?.requiredStrings(),
            filter = wire.optionalObject("where")?.let(TablePredicate::of),
            search = wire.optionalString("search"),
            order = wire.optionalArray("order")?.orders() ?: emptyList(),
            take = wire.requiredInt("take"),
            cursor = wire.optionalString("cursor"),
        )
    }
}

/** An aggregate (`TableAggregateQuerySchema`). No dimensions means one row of totals. */
internal data class TableAggregateQuery(
    val from: String,
    val filter: TablePredicate? = null,
    val search: String? = null,
    val dimensions: List<TableDimension> = emptyList(),
    val metrics: List<TableMetric>,
    val having: TableHaving? = null,
    val order: List<TableOrder> = emptyList(),
    val take: Int,
) {
    fun wire(): JSONObject {
        val wire = JSONObject().put("version", "0").put("mode", "aggregate").put("from", from)
            .put("dimensions", JSONArray(dimensions.map(TableDimension::wire)))
            .put("metrics", JSONArray(metrics.map(TableMetric::wire))).put("take", take)
        filter?.let { wire.put("where", it.wire()) }
        search?.let { wire.put("search", it) }
        having?.let { wire.put("having", it.wire()) }
        if (order.isNotEmpty()) wire.put("order", order.orderWire())
        return wire
    }

    companion object {
        fun of(wire: JSONObject) = TableAggregateQuery(
            from = wire.requiredString("from"),
            filter = wire.optionalObject("where")?.let(TablePredicate::of),
            search = wire.optionalString("search"),
            dimensions = wire.requiredArray("dimensions").requiredObjects().map(TableDimension::of),
            metrics = wire.requiredArray("metrics").requiredObjects().map(TableMetric::of),
            having = wire.optionalObject("having")?.let(TableHaving::of),
            order = wire.optionalArray("order")?.orders() ?: emptyList(),
            take = wire.requiredInt("take"),
        )
    }
}

/** The query document (`TableQuerySchema`). */
internal sealed class TableQueryDocument {
    data class Records(val query: TableRecordsQuery) : TableQueryDocument()
    data class Aggregate(val query: TableAggregateQuery) : TableQueryDocument()

    fun wire(): JSONObject = when (this) {
        is Records -> query.wire()
        is Aggregate -> query.wire()
    }

    val filter: TablePredicate?
        get() = when (this) {
            is Records -> query.filter
            is Aggregate -> query.filter
        }

    val order: List<TableOrder>
        get() = when (this) {
            is Records -> query.order
            is Aggregate -> query.order
        }

    val search: String?
        get() = when (this) {
            is Records -> query.search
            is Aggregate -> query.search
        }

    /** The same document, asking for the page after the one it answered. */
    fun next(cursor: String): TableQueryDocument = when (this) {
        is Records -> Records(query.copy(cursor = cursor))
        is Aggregate -> this
    }

    companion object {
        fun of(wire: JSONObject): TableQueryDocument = when (wire.requiredString("mode")) {
            "records" -> Records(TableRecordsQuery.of(wire))
            "aggregate" -> Aggregate(TableAggregateQuery.of(wire))
            else -> throw TableShapeError("mode")
        }
    }
}

/** A summary: rows grouped by one to three columns, and what to show for each group. */
internal data class TableSummaryParts(
    val dimensions: List<TableDimension>,
    val metrics: List<TableMetric>,
    val having: TableHaving? = null,
)

/** What the bar above a table has set: Filter, Sort, Columns, Summarise and Search (`TableQueryParts`). */
internal data class TableQueryParts(
    /** Filter: the conditions, null for none. */
    val filter: TablePredicate? = null,
    /** Sort: up to three columns. */
    val order: List<TableOrder> = emptyList(),
    /** The keys of the columns hidden from the list. */
    val hidden: List<String> = emptyList(),
    /** Summarise: null while the list shows rows. */
    val summary: TableSummaryParts? = null,
    val search: String = "",
) {
    /** One for each condition, however they are grouped. */
    val conditionCount: Int get() = filter?.conditionCount ?: 0

    /** The search as the document carries it: trimmed, and no longer than the limit. */
    val trimmedSearch: String get() = search.trim().take(TableQueryLimit.SEARCH_LENGTH)

    /** Fewer rows than the table's are shown: a filter or a search narrows them. */
    val isNarrowed: Boolean get() = conditionCount > 0 || trimmedSearch.isNotEmpty()

    /** A sort or hidden column changes the file even when every row matches. */
    val offersViewExport: Boolean get() = isNarrowed || order.isNotEmpty() || summary != null || hidden.isNotEmpty()

    companion object {
        val EMPTY = TableQueryParts()
    }
}

/** The parts a query document describes, with the columns a view's layout hides. */
internal fun tablePartsFromQuery(query: TableQueryDocument, hidden: List<String> = emptyList()): TableQueryParts {
    val summary = (query as? TableQueryDocument.Aggregate)?.query?.let {
        TableSummaryParts(dimensions = it.dimensions, metrics = it.metrics, having = it.having)
    }
    return TableQueryParts(
        filter = query.filter, order = query.order, hidden = hidden, summary = summary, search = query.search ?: "",
    )
}

/** What a saved view shows when it is opened; All rows is every row, unsorted. */
internal fun tablePartsFromView(view: TableView?): TableQueryParts =
    if (view == null) TableQueryParts.EMPTY else tablePartsFromQuery(view.query, view.layout.hiddenColumns)

/** The query document the parts describe, on the table named `tableKey`. A summary is an aggregate
 * of up to 1,000 groups; rows are a page of 200, naming only the shown columns when some are hidden. */
internal fun tableQueryDocument(tableKey: String, parts: TableQueryParts, liveKeys: List<String>): TableQueryDocument {
    val search = parts.trimmedSearch
    val words = if (search.isEmpty()) null else search
    val summary = parts.summary
    if (summary != null) {
        return TableQueryDocument.Aggregate(
            TableAggregateQuery(
                from = tableKey, filter = parts.filter, search = words, dimensions = summary.dimensions,
                metrics = summary.metrics, having = summary.having, order = parts.order, take = TableQueryLimit.TAKE,
            ),
        )
    }
    val shown = liveKeys.filter { it !in parts.hidden }
    return TableQueryDocument.Records(
        TableRecordsQuery(
            from = tableKey, select = if (parts.hidden.isEmpty() || shown.isEmpty()) null else shown,
            filter = parts.filter, search = words, order = parts.order, take = TableQueryLimit.PAGE_ROWS,
        ),
    )
}

/** Only a different tab or a change to what it shows replaces a draft. */
internal data class TableViewSource(val id: String?, val parts: TableQueryParts) {
    constructor(view: TableView?) : this(view?.id, tablePartsFromView(view))
}

/** Save the current search with the query. Column visibility belongs to the layout. */
internal fun tableViewQuery(tableKey: String, parts: TableQueryParts, search: String): TableQueryDocument =
    tableQueryDocument(tableKey, parts.copy(search = search, hidden = emptyList()), emptyList())

/** Whether two sets of parts show the same thing (`sameTableQueryParts`). */
internal fun tablePartsMatch(left: TableQueryParts, right: TableQueryParts): Boolean =
    left.filter == right.filter && left.order == right.order && left.hidden == right.hidden
        && left.summary == right.summary && left.trimmedSearch == right.trimmedSearch

/** Save as a view appears only when what is showing differs from the selected tab (`offersSaveView`).
 * On All rows, while a filter, a sort or a summary is on; on a saved view, once its filter, sort,
 * summary or columns were changed since it was opened. A search alone is a lookup, not something to keep. */
internal fun tableOffersSaveView(parts: TableQueryParts, view: TableView?): Boolean {
    if (view == null) return parts.conditionCount > 0 || parts.order.isNotEmpty() || parts.summary != null
    return !tablePartsMatch(parts.copy(search = ""), tablePartsFromView(view).copy(search = ""))
}

/** What is shown for each group (`Measure` on the web). Number of rows needs no column. */
internal data class TableMeasure(val operation: TableMeasureOperation, val field: String?)

internal enum class TableMeasureOperation(val wire: String) {
    COUNT("count"), FILLED("filled"), SUM("sum"), AVG("avg"), MIN("min"), MAX("max"), COUNT_DISTINCT("countDistinct");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("op")

        /** The measures a column offers: a value in it and different values for any; figures for
         * numbers; ends for dates (`measureOpsFor`). */
        fun offered(type: TableColumnType): List<TableMeasureOperation> = when {
            type.isNumber -> listOf(FILLED, SUM, AVG, MIN, MAX, COUNT_DISTINCT)
            type.isTime -> listOf(FILLED, MIN, MAX, COUNT_DISTINCT)
            else -> listOf(FILLED, COUNT_DISTINCT)
        }
    }
}

private val numberOfRows = TableMeasure(TableMeasureOperation.COUNT, null)

/** A summary is on once it groups by something; with no group and nothing to show it is nothing
 * (`summaryParts` on the web). */
internal fun tableSummaryParts(
    groups: List<Pair<String, String?>>, measures: List<TableMeasure>,
): TableSummaryParts? {
    if (groups.isEmpty() && measures.isEmpty()) return null
    val shown = if (measures.isEmpty()) listOf(numberOfRows) else measures
    val metrics = shown.mapIndexed { index, measure ->
        val id = "m${index + 1}"
        val field = measure.field
        when {
            measure.operation == TableMeasureOperation.COUNT || field == null ->
                TableMetric(id = id, operation = "count", field = null, filter = null)
            measure.operation == TableMeasureOperation.FILLED -> TableMetric(
                id = id, operation = "count", field = null,
                filter = TablePredicate.Field(
                    TableFieldPredicate(field = field, comparison = TableComparison.IS_NOT_NULL),
                ),
            )
            else -> TableMetric(id = id, operation = measure.operation.wire, field = field, filter = null)
        }
    }
    return TableSummaryParts(
        dimensions = groups.take(TableQueryLimit.GROUPS).map { TableDimension.group(it.first, it.second) },
        metrics = metrics,
    )
}

/** The draft a summary is, for the Summarise sheet; null when that cannot be drawn and it stays as it is. */
internal fun tableMeasures(summary: TableSummaryParts?): Pair<List<Pair<String, String?>>, List<TableMeasure>>? {
    if (summary == null) return emptyList<Pair<String, String?>>() to emptyList<TableMeasure>()
    if (summary.having != null || summary.dimensions.size > TableQueryLimit.GROUPS) return null
    val groups = summary.dimensions.map { it.field to it.grain }
    val measures = mutableListOf<TableMeasure>()
    for (metric in summary.metrics) {
        if (metric.operation != "count") {
            val operation = TableMeasureOperation.of(metric.operation)
            if (metric.filter != null || metric.field == null) return null
            measures.add(TableMeasure(operation, metric.field))
            continue
        }
        val leaf = (metric.filter as? TablePredicate.Field)?.leaf
        if (leaf == null) {
            if (metric.filter != null) return null
            measures.add(TableMeasure(TableMeasureOperation.COUNT, null))
        } else if (leaf.comparison == TableComparison.IS_NOT_NULL) {
            measures.add(TableMeasure(TableMeasureOperation.FILLED, leaf.field))
        } else return null
    }
    return groups to measures
}

/** A sort that still names something: after a summary changes, sorts on what it no longer has go. */
internal fun tableKeptOrder(order: List<TableOrder>, available: List<String>): List<TableOrder> =
    order.filter { it.field in available }

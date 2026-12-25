package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** The most totals one query answers (`TABLE_QUERY_LIMITS.maxMetrics`). */
private const val MAX_TOTALS = 16

/** One total: the column it stands under, and what is worked out. */
internal data class TableTotal(val field: TableQueryField, val summary: String)

/** How a table's rows are laid out and what is worked out under them: the columns' widths and the
 * footer's totals (`useGridLayout.ts` and `footer-query.ts` on the web). A saved view keeps both with
 * its layout, for everyone who opens it; All rows keeps them per person, on this device.
 * The same rules live in ios/Tables/TableLayoutModel.swift. */
internal class TableLayoutModel(
    private val session: PageSession, private val context: Context, private val page: TablePageModel,
) {
    /** All rows' own layout. */
    private var stored by mutableStateOf(
        TableViewLayout(
            hiddenColumns = emptyList(),
            widths = kept(PersonPreferences.TableWidths).mapNotNull { (key, raw) ->
                raw.toDoubleOrNull()?.let { key to it }
            }.toMap(),
            footer = kept(PersonPreferences.TableFooters),
        ),
    )

    /** A saved view's layout as it was just changed here, until the server has answered. */
    private var waiting by mutableStateOf<Pair<String, TableViewLayout>?>(null)
    private var keeping = 0

    /** The totals the server worked out, by column. */
    private var values by mutableStateOf<Map<String, TableCell>>(emptyMap())

    /** The last read of the totals failed. */
    private var unread by mutableStateOf(false)

    // Where it is kept

    /** What this person kept for All rows. `tableId` alone is the key of an earlier version, which one
     * person's sign-out removes for everybody. */
    private fun kept(kind: PersonPreferences): Map<String, String> {
        val preferences = PersonStore.preferences(context, kind)
        val raw = preferences.getString(PersonStore.key(session.route, page.tableId), null)
            ?: preferences.getString(page.tableId, null) ?: return emptyMap()
        val held = runCatching { JSONObject(raw) }.getOrNull() ?: return emptyMap()
        return held.keys().asSequence().associateWith { held.optString(it) }
    }

    private fun store(kind: PersonPreferences, held: Map<String, Any>) {
        PersonStore.preferences(context, kind).edit()
            .putString(PersonStore.key(session.route, page.tableId), JSONObject(held).toString()).apply()
    }

    /** The layout on show: the open view's, or this person's own for All rows. */
    val shown: TableViewLayout
        get() {
            val view = page.selectedView ?: return stored
            return waiting?.takeIf { it.first == view.id }?.second ?: view.layout
        }

    fun width(column: TableColumn): Double =
        TableGridShape.width(shown.widths[column.key], column.style.type, column.name)

    /** Keeps a column's width. Answers the sentence for a refusal. */
    suspend fun resize(column: String, width: Double): String? =
        keep(shown.widths + (column to width), shown.footer)

    /** Keeps what is worked out under a column. Answers the sentence for a refusal. */
    suspend fun choose(column: String, summary: String): String? =
        keep(shown.widths, if (summary == "none") shown.footer - column else shown.footer + (column to summary))

    private suspend fun keep(widths: Map<String, Double>, footer: Map<String, String>): String? {
        val view = page.selectedView
        if (view == null) {
            stored = stored.copy(widths = widths, footer = footer)
            store(PersonPreferences.TableWidths, widths)
            store(PersonPreferences.TableFooters, footer)
            return null
        }
        waiting = view.id to TableViewLayout(view.layout.hiddenColumns, widths, footer)
        val current = ++keeping
        val layout = JSONObject().put("hiddenColumns", JSONArray(view.layout.hiddenColumns))
            .put("widths", JSONObject(widths)).put("footer", JSONObject(footer))
        return try {
            page.keptLayout(session.updateTableView(page.tableId, view.id, JSONObject().put("layout", layout)))
            if (current == keeping) page.load(page.viewId)
            null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            session.tablesFailure(error)
        } finally {
            if (current == keeping) waiting = null
        }
    }

    // The totals

    /** The columns on show, as a query names them. */
    val columns: List<TableQueryField> get() = page.shownColumns.mapNotNull { page.fields[it.key] }

    val totals: List<TableTotal>
        get() {
            val footer = shown.footer
            return columns.mapNotNull { field ->
                footer[field.key]?.takeIf { it != "none" && it in choices(field.style.type) }
                    ?.let { TableTotal(field, it) }
            }.take(MAX_TOTALS)
        }

    /** The counts for every column, the figures for numbers, the ends for dates. */
    fun choices(type: TableColumnType): List<String> {
        val counts = listOf("none", "filled", "empty", "unique")
        return when {
            type.isNumber -> counts + listOf("sum", "avg", "min", "max")
            type.isTime -> counts + listOf("min", "max")
            else -> counts
        }
    }

    /** Dates say Earliest and Latest where numbers say Lowest and Highest. */
    fun choiceName(type: TableColumnType, summary: String): String {
        val word = when {
            type.isTime && summary == "min" -> "earliest"
            type.isTime && summary == "max" -> "latest"
            else -> summary
        }
        return session.tables("footer.choices.$word")
    }

    private fun metric(total: TableTotal, id: String): TableMetric {
        val field = total.field.key
        return when (total.summary) {
            "filled", "empty" -> {
                val comparison = if (total.summary == "filled") TableComparison.IS_NOT_NULL else TableComparison.IS_NULL
                TableMetric(id, "count", null, TablePredicate.Field(TableFieldPredicate(field, comparison)))
            }
            "unique" -> TableMetric(id, "countDistinct", field, null)
            else -> TableMetric(id, total.summary, field, null)
        }
    }

    fun text(total: TableTotal): String {
        if (unread) return "–"
        val value = values[total.field.key]
        if (value == null || value == TableCell.Empty) return ""
        val figure = tableFigureOf(value)
        if (total.summary in listOf("filled", "empty", "unique")) {
            return figure?.let { session.tableCount(it.toInt()) } ?: tableCellText(value)
        }
        val style = total.field.style
        if (total.summary == "avg" && figure != null) {
            val places = if (style.type == TableColumnType.DECIMAL) style.scale ?: 2 else 2
            return tableWithUnit(TableFormats.figure(figure, session.copy.locale, places), style.unit)
        }
        return session.tableCell(style, value)
    }

    /** One aggregate the server runs over the same filter and search as the rows. */
    suspend fun read() {
        val asked = totals
        val key = page.detail?.table?.key
        if (asked.isEmpty() || key == null) {
            values = emptyMap()
            return
        }
        val query = TableQueryDocument.Aggregate(
            TableAggregateQuery(
                from = key, filter = page.parts.filter, search = page.parts.trimmedSearch.ifEmpty { null },
                metrics = asked.mapIndexed { index, total -> metric(total, "f$index") }, take = 1,
            ),
        )
        try {
            val group = (session.tableQuery(page.tableId, query) as? TableQueryResult.Aggregate)?.groups?.firstOrNull()
            values = asked.mapIndexedNotNull { index, total ->
                group?.get("f$index")?.let { total.field.key to it }
            }.toMap()
            unread = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            unread = true
        }
    }
}

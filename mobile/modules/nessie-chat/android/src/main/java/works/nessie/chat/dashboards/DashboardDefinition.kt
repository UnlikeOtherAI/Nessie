package works.nessie.chat

import org.json.JSONObject

// A widget's definition: the discriminated union on `kind` in `WidgetDefinitionSchema`.

internal class DashboardNumberFormat(
    val kind: String, val precision: Int? = null, val currency: String? = null, val unit: String? = null,
) {
    companion object {
        fun of(value: JSONObject): DashboardNumberFormat? {
            val kind = value.dashboardString("kind") ?: return null
            return DashboardNumberFormat(
                kind, (value.opt("precision") as? Number)?.toInt(),
                value.dashboardString("currency"), value.dashboardString("unit"),
            )
        }
    }
}

internal class DashboardPresentationText(value: JSONObject) {
    val title = value.text("title")
    val subtitle = value.dashboardString("subtitle")
    val detail = value.dashboardString("detail")
    val caption = value.dashboardString("caption")
    val tone = value.dashboardString("tone") ?: "neutral"
    val statusLabel = value.obj("status").dashboardString("label")
    val statusTone = value.obj("status").dashboardString("tone")
}

internal class DashboardSeries(val key: String, val label: String)

internal class DashboardTableColumn(
    val key: String,
    val label: String,
    val linkTo: String?,
    val format: DashboardNumberFormat?,
    val display: String,
    val tones: Map<String, String>,
)

internal class DashboardCategoryBinding(
    val category: String, val series: List<DashboardSeries>, val sort: String, val limit: Int,
)

internal sealed interface DashboardBinding {
    class Stat(val value: String, val compareTo: String?, val higherIsBetter: Boolean, val spark: String?) :
        DashboardBinding
    class Timeseries(val x: String, val series: List<DashboardSeries>) : DashboardBinding
    class Bar(val categories: DashboardCategoryBinding, val horizontal: Boolean) : DashboardBinding
    class Donut(val categories: DashboardCategoryBinding) : DashboardBinding
    class Gauge(val value: String, val target: String) : DashboardBinding
    class Scatter(val x: String, val y: String, val label: String?) : DashboardBinding
    class Table(
        val columns: List<DashboardTableColumn>, val sortKey: String?, val ascending: Boolean, val maxRows: Int,
    ) : DashboardBinding
    class Status(val state: String, val since: String?, val stateMap: Map<String, String>) : DashboardBinding
}

private fun JSONObject.stringMap(): Map<String, String> =
    keys().asSequence().mapNotNull { key -> dashboardString(key)?.let { key to it } }.toMap()

internal class DashboardDefinition(
    val kind: String,
    val presentation: DashboardPresentationText,
    val format: DashboardNumberFormat?,
    val binding: DashboardBinding,
    /** A stat's mark, one of the schema's own words. */
    val icon: String?,
    /** How a time series is drawn, and whether it or a bar chart stacks, with the schema's defaults. */
    val shape: String,
    val curve: String,
    val stacked: Boolean,
) {
    companion object {
        fun of(value: JSONObject): DashboardDefinition? {
            if ((value.opt("schemaVersion") as? Number)?.toInt() != 1) return null
            val kind = value.dashboardString("kind") ?: return null
            val binding = binding(kind, value) ?: return null
            return DashboardDefinition(
                kind, DashboardPresentationText(value.obj("presentation")),
                value.optJSONObject("format")?.let(DashboardNumberFormat::of), binding,
                if (kind == "stat") value.obj("options").dashboardString("icon") else null,
                value.obj("options").dashboardString("shape") ?: "line",
                value.obj("options").dashboardString("curve") ?: "linear",
                value.obj("options").optBoolean("stacked"),
            )
        }

        private fun binding(kind: String, value: JSONObject): DashboardBinding? {
            val bound = value.obj("binding")
            val series = bound.rows("series").mapNotNull { item ->
                item.dashboardString("key")?.let { DashboardSeries(it, item.dashboardString("label") ?: it) }
            }
            return when (kind) {
                "stat" -> bound.dashboardString("value")?.let {
                    DashboardBinding.Stat(
                        it, bound.dashboardString("compareTo"), bound.optBoolean("higherIsBetter", true),
                        bound.dashboardString("spark"),
                    )
                }
                "timeseries" -> bound.dashboardString("x")?.takeIf { series.isNotEmpty() }
                    ?.let { DashboardBinding.Timeseries(it, series) }
                "bar" -> bound.dashboardString("category")?.takeIf { series.isNotEmpty() }?.let {
                    DashboardBinding.Bar(
                        categories(bound, it, series), value.obj("options").text("orientation") == "horizontal",
                    )
                }
                "donut" -> bound.dashboardString("category")?.let { category ->
                    bound.dashboardString("value")?.let {
                        DashboardBinding.Donut(categories(bound, category, listOf(DashboardSeries(it, it))))
                    }
                }
                "gauge" -> bound.dashboardString("value")?.let { amount ->
                    bound.dashboardString("target")?.let { DashboardBinding.Gauge(amount, it) }
                }
                "scatter" -> bound.dashboardString("x")?.let { x ->
                    bound.dashboardString("y")?.let { DashboardBinding.Scatter(x, it, bound.dashboardString("label")) }
                }
                "table" -> table(bound)
                "status" -> bound.dashboardString("state")?.let {
                    DashboardBinding.Status(it, bound.dashboardString("since"), bound.obj("stateMap").stringMap())
                }
                else -> null
            }
        }

        private fun table(bound: JSONObject): DashboardBinding? {
            val columns = bound.rows("columns").mapNotNull { item ->
                item.dashboardString("key")?.let { key ->
                    DashboardTableColumn(
                        key, item.dashboardString("label") ?: key, item.dashboardString("linkTo"),
                        item.optJSONObject("format")?.let(DashboardNumberFormat::of),
                        item.dashboardString("display") ?: "text", item.obj("tones").stringMap(),
                    )
                }
            }
            if (columns.isEmpty()) return null
            val sort = bound.obj("sort")
            return DashboardBinding.Table(
                columns, sort.dashboardString("key"), sort.text("direction") == "asc",
                (bound.opt("maxRows") as? Number)?.toInt() ?: 50,
            )
        }

        private fun categories(
            bound: JSONObject, category: String, series: List<DashboardSeries>,
        ) = DashboardCategoryBinding(
            category, series, bound.dashboardString("sort") ?: "value_desc",
            (bound.opt("limit") as? Number)?.toInt() ?: 8,
        )
    }
}

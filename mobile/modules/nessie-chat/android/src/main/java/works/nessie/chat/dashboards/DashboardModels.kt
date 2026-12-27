package works.nessie.chat

import org.json.JSONObject

// What `/api/v1/integrations/dashboards*` serves, typed from `packages/schemas/src/dashboards.ts`.
// A definition this build cannot read draws as "unsupported" and never as partial output.

internal class DashboardFailure(message: String) : Exception(message)

internal const val DASHBOARDS_ROOT = "/api/v1/integrations/dashboards"
internal const val DASHBOARD_WIDGETS_ROOT = "/api/v1/integrations/dashboard-widgets"

internal val DASHBOARD_BREAKPOINTS = listOf("lg", "md", "sm")

/** A field that is a non-empty string, else null. */
internal fun JSONObject.dashboardString(name: String): String? = (opt(name) as? String)?.takeIf { it.isNotEmpty() }

private fun JSONObject.dashboardInt(name: String): Int? = (opt(name) as? Number)?.toInt()

private fun JSONObject.requiredDashboardString(name: String): String =
    dashboardString(name) ?: throw DashboardFailure("$name is missing")

internal data class DashboardRect(val widgetId: String, val x: Int, val y: Int, val w: Int, val h: Int) {
    fun wire(): JSONObject = JSONObject().put("widgetId", widgetId).put("x", x).put("y", y).put("w", w).put("h", h)

    companion object {
        fun of(value: JSONObject): DashboardRect? {
            val id = value.dashboardString("widgetId")
            val x = value.dashboardInt("x")
            val y = value.dashboardInt("y")
            val w = value.dashboardInt("w")
            val h = value.dashboardInt("h")
            if (id == null || x == null || y == null || w == null || h == null) return null
            return DashboardRect(id, x, y, w, h)
        }
    }
}

/** A widget as the dashboard holds it; `spec` is kept whole so an edit sends back all of it. */
internal class DashboardWidget(val id: String, val sourceId: String, val kind: String, val spec: JSONObject) {
    val title: String get() = spec.obj("presentation").text("title")

    companion object {
        fun of(value: JSONObject): DashboardWidget = DashboardWidget(
            value.requiredDashboardString("id"), value.requiredDashboardString("sourceId"),
            value.requiredDashboardString("kind"), value.obj("spec"),
        )
    }
}

internal class DashboardSummary(val id: String, val title: String, val updatedAt: String, val byAgent: Boolean) {
    companion object {
        fun of(value: JSONObject): DashboardSummary = DashboardSummary(
            value.requiredDashboardString("id"), value.requiredDashboardString("title"),
            value.text("updatedAt"), value.text("createdByType") == "agent",
        )
    }
}

internal class DashboardInsight(val id: String, val text: String, val tone: String)

internal class DashboardDetail(
    val id: String,
    val projectId: String,
    val title: String,
    val description: String,
    val revision: Int,
    val viewerCanDelete: Boolean,
    val viewerCanEdit: Boolean,
    val layout: Map<String, List<DashboardRect>>,
    val widgets: List<DashboardWidget>,
    val insights: List<DashboardInsight>,
    val filters: List<String>,
    val attributions: List<DashboardAttribution>,
) {
    /** Widgets in the order a phone reads them: the narrow layout, row by row. */
    val orderedWidgets: List<DashboardWidget>
        get() {
            val places = layout["sm"].orEmpty().associateBy { it.widgetId }
            return widgets.sortedWith(
                compareBy({ places[it.id]?.y ?: Int.MAX_VALUE }, { places[it.id]?.x ?: Int.MAX_VALUE }),
            )
        }

    companion object {
        fun of(value: JSONObject): DashboardDetail {
            val presentation = value.obj("presentation")
            return DashboardDetail(
                id = value.requiredDashboardString("id"),
                projectId = value.requiredDashboardString("projectId"),
                title = value.requiredDashboardString("title"),
                description = value.dashboardString("description").orEmpty(),
                revision = value.dashboardInt("revision") ?: throw DashboardFailure("revision is missing"),
                viewerCanDelete = value.optBoolean("viewerCanDelete"),
                viewerCanEdit = value.optBoolean("viewerCanEdit"),
                layout = DASHBOARD_BREAKPOINTS.associateWith { name ->
                    value.obj("layout").rows(name).mapNotNull(DashboardRect::of)
                },
                widgets = value.rows("widgets").map(DashboardWidget::of),
                insights = presentation.rows("insights").map {
                    DashboardInsight(it.text("id"), it.text("text"), it.text("tone"))
                },
                filters = presentation.rows("filters").mapNotNull { it.dashboardString("label") },
                attributions = presentation.rows("attributions").map(DashboardAttribution::of),
            )
        }
    }
}

internal class DashboardColumn(val key: String, val label: String, val type: String)

internal class DashboardDataset(val columns: List<DashboardColumn>, val rows: List<JSONObject>) {
    fun column(key: String): DashboardColumn? = columns.firstOrNull { it.key == key }

    companion object {
        fun of(value: JSONObject): DashboardDataset = DashboardDataset(
            value.rows("columns").map {
                val key = it.requiredDashboardString("key")
                DashboardColumn(key, it.dashboardString("label") ?: key, it.text("type"))
            },
            value.rows("rows"),
        )
    }
}

internal class DashboardProjection(
    val widgetId: String,
    val state: String,
    val definition: DashboardDefinition?,
    val dataset: DashboardDataset?,
    val errorCode: String?,
    val fetchedAt: String?,
    val isSnapshot: Boolean,
    val authorityLabel: String?,
) {
    companion object {
        fun of(value: JSONObject): DashboardProjection = DashboardProjection(
            widgetId = value.requiredDashboardString("widgetId"),
            state = value.requiredDashboardString("state"),
            definition = value.optJSONObject("definition")?.let(DashboardDefinition::of),
            dataset = value.optJSONObject("dataset")?.let(DashboardDataset::of),
            errorCode = value.dashboardString("errorCode"),
            fetchedAt = value.dashboardString("fetchedAt"),
            isSnapshot = value.dashboardString("snapshotId") != null,
            authorityLabel = value.dashboardString("authorityLabel"),
        )
    }
}

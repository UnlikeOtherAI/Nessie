package works.nessie.chat

// Where widgets may sit on the dashboard's grid. The same numbers as the web and the server.

/** The smallest and largest a kind of widget may be, as `DASHBOARD_WIDGET_SIZES` says. */
internal data class DashboardSizeLimit(val minWidth: Int, val minHeight: Int, val maxWidth: Int, val maxHeight: Int)

internal fun dashboardSizeLimit(kind: String): DashboardSizeLimit = when (kind) {
    "stat" -> DashboardSizeLimit(3, 3, 12, 8)
    "status" -> DashboardSizeLimit(3, 2, 12, 6)
    "timeseries", "bar" -> DashboardSizeLimit(4, 5, 12, 20)
    "donut" -> DashboardSizeLimit(4, 5, 8, 16)
    "gauge" -> DashboardSizeLimit(3, 4, 6, 12)
    "scatter" -> DashboardSizeLimit(4, 5, 12, 20)
    "table" -> DashboardSizeLimit(4, 5, 12, 30)
    else -> DashboardSizeLimit(1, 1, 12, 40)
}

/** Every widget has a place in an arrangement, and nothing else does, as `completeDashboardLayout` does. */
internal fun dashboardCompleted(
    rects: List<DashboardRect>, widgetIds: List<String>, columns: Int, width: Int,
): List<DashboardRect> {
    val known = rects.filter { it.widgetId in widgetIds }
    val placed = known.map { it.widgetId }.toSet()
    var top = known.maxOfOrNull { it.y + it.h } ?: 0
    val added = widgetIds.filter { it !in placed }.mapIndexed { index, id ->
        val rect = DashboardRect(id, (index * width) % columns, top, minOf(width, columns), 6)
        if ((index + 1) * width >= columns) top += 6
        rect
    }
    return known + added
}

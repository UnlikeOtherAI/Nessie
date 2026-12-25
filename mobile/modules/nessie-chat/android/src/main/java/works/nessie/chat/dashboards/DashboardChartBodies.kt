package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*
import kotlin.math.abs

// The chart widgets: the design system's charts, then the same values as words where the chart does not say them.

/** The most slices a ring tells apart before the rest fold together, as on the web. */
private const val SLICE_LIMIT = 8

/** One mark's colour: the author's tone where it says something about state, the first series colour otherwise. */
internal fun dashboardMarkTone(name: String): NessieChartTone {
    val tone = dashboardTone(name)
    return if (tone == NessieTone.Neutral || tone == NessieTone.Accent) NessieChartTone.Series(0)
    else NessieChartTone.Status(tone)
}

private fun dashboardShape(name: String) = when (name) {
    "line" -> NessieSeriesShape.Line
    "area" -> NessieSeriesShape.Area
    else -> NessieSeriesShape.Column
}

private fun dashboardCurve(name: String) = when (name) {
    "monotone" -> NessieSeriesCurve.Smooth
    "step" -> NessieSeriesCurve.Step
    else -> NessieSeriesCurve.Linear
}

private fun dashboardScale(lines: List<NessieChartSeries>) =
    lines.flatMap { it.values.filterNotNull() }.maxOfOrNull { abs(it) } ?: 0.0

@Composable
internal fun DashboardTimeseriesBody(
    session: PageSession, definition: DashboardDefinition, dataset: DashboardDataset,
    binding: DashboardBinding.Timeseries,
) {
    val single = binding.series.size == 1
    val lines = binding.series.mapIndexed { index, series ->
        val tone =
            if (single) dashboardMarkTone(definition.presentation.tone) else NessieChartTone.Series(index)
        NessieChartSeries(series.label, tone, dataset.rows.map { it.dashboardNumber(series.key) })
    }
    val scale = dashboardScale(lines)
    NessieSeriesChart(
        definition.presentation.title,
        dataset.rows.map { session.dashboardAxisText(it.opt(binding.x)) },
        lines,
        shape = dashboardShape(definition.shape),
        curve = dashboardCurve(definition.curve),
        stacked = definition.stacked,
        format = { session.dashboardNumberText(it, definition.format) },
        axisFormat = { session.dashboardAxisNumber(it, definition.format, scale) },
    )
    // Newest first: the list answers "what is it now" before "what was it".
    val rows = dataset.rows.asReversed()
    DashboardEntryList(session, rows.size, besideChart = true) { index ->
        NessieDataRow(
            session.dashboardAxisText(rows[index].opt(binding.x)),
            cells = binding.series.map {
                NessieDataCell(it.label, session.dashboardCellText(rows[index].opt(it.key), definition.format))
            },
        )
    }
}

/** Horizontal bars write every value out themselves; columns have the same values listed under them. */
@Composable
internal fun DashboardBarBody(
    session: PageSession, definition: DashboardDefinition, dataset: DashboardDataset, bar: DashboardBinding.Bar,
) {
    val binding = bar.categories
    val rows = dashboardCategories(dataset, binding).take(binding.limit)
    val single = binding.series.size == 1
    val preview = LocalDashboardPreview.current
    var expanded by remember { mutableStateOf(false) }
    val few = if (preview) 3 else DASHBOARD_ROW_PREVIEW
    val visible = if (!bar.horizontal || expanded) rows else rows.take(few)
    val lines = binding.series.mapIndexed { index, line ->
        val tone =
            if (single) dashboardMarkTone(definition.presentation.tone) else NessieChartTone.Series(index)
        NessieChartSeries(line.label, tone, visible.map { it.values[line.key] })
    }
    val format: (Double) -> String = { session.dashboardNumberText(it, definition.format) }
    if (bar.horizontal) {
        NessieBarRows(visible.map { it.name }, lines, stacked = definition.stacked, format = format)
        if (rows.size > visible.size && !preview) {
            val more = session.dashboards("moreRows", "count" to rows.size - visible.size)
            NessieLink(more, onClick = { expanded = true })
        }
        return
    }
    val scale = dashboardScale(lines)
    NessieSeriesChart(
        definition.presentation.title,
        rows.map { it.name },
        lines,
        stacked = definition.stacked,
        format = format,
        axisFormat = { session.dashboardAxisNumber(it, definition.format, scale) },
    )
    DashboardEntryList(session, rows.size, besideChart = true) { index ->
        NessieDataRow(
            rows[index].name,
            cells = binding.series.map { line ->
                val value = rows[index].values[line.key]
                NessieDataCell(
                    line.label, value?.let { session.dashboardNumberText(it, definition.format) } ?: "—",
                )
            },
        )
    }
}

@Composable
internal fun DashboardDonutBody(
    session: PageSession, definition: DashboardDefinition, dataset: DashboardDataset,
    binding: DashboardCategoryBinding,
) {
    val key = binding.series.first().key
    val ranked = dashboardCategories(dataset, binding)
        .map { it.name to (it.values[key] ?: 0.0) }
        .filter { it.second > 0 }
        .take(binding.limit)
    // Past eight, the smallest slices fold into one neutral "Other".
    val folded = ranked.size > SLICE_LIMIT
    val slices = if (!folded) ranked else ranked.take(SLICE_LIMIT - 1) +
        (session.dashboards("other") to ranked.drop(SLICE_LIMIT - 1).sumOf { it.second })
    val total = slices.sumOf { it.second }
    if (slices.isEmpty()) {
        DashboardPlaceholder(session.dashboards("noPositiveValues"))
        return
    }
    NessieDonutChart(
        definition.presentation.title,
        slices.mapIndexed { index, (name, amount) ->
            val share = session.dashboardNumberText(amount / total, DashboardNumberFormat("percent", 0))
            NessieChartSlice(
                name, amount, session.dashboardNumberText(amount, definition.format) + " · " + share,
                if (folded && index == slices.lastIndex) NessieChartTone.Other else NessieChartTone.Series(index),
            )
        },
        total = session.dashboardNumberText(total, definition.format),
        totalCaption = session.dashboards("total"),
    )
}

@Composable
internal fun DashboardGaugeBody(
    session: PageSession, definition: DashboardDefinition, dataset: DashboardDataset, gauge: DashboardBinding.Gauge,
) {
    val row = dataset.rows.lastOrNull()
    val current = row?.dashboardNumber(gauge.value)
    val goal = row?.dashboardNumber(gauge.target)
    val ratio = if (current != null && goal != null && goal > 0) (current / goal).coerceIn(0.0, 1.0) else null
    val caption = goal?.let {
        session.dashboards("ofValue", "value" to session.dashboardNumberText(it, definition.format))
    }
    NessieGauge(
        label = ratio?.let { session.dashboards("percentOfTarget", "percent" to Math.round(it * 100)) }
            ?: session.dashboards("noPositiveTarget"),
        ratio = ratio,
        value = current?.let { session.dashboardNumberText(it, definition.format) } ?: "—",
        caption = caption ?: session.dashboards("noTarget"),
        tone = dashboardMarkTone(definition.presentation.tone),
    )
    if (ratio != null) {
        val share = session.dashboardNumberText(ratio, DashboardNumberFormat("percent", 0))
        DashboardNote(session.dashboards("targetProgress", "percent" to share))
    }
}

@Composable
internal fun DashboardScatterBody(
    session: PageSession, definition: DashboardDefinition, dataset: DashboardDataset,
    scatter: DashboardBinding.Scatter,
) {
    val points = dataset.rows.filter {
        it.dashboardNumber(scatter.x) != null && it.dashboardNumber(scatter.y) != null
    }
    fun name(index: Int) = scatter.label?.let { dashboardPlain(points[index].opt(it)) } ?: "#${index + 1}"
    val dots = points.mapIndexed { index, row ->
        NessieScatterPoint(name(index), row.dashboardNumber(scatter.x) ?: 0.0, row.dashboardNumber(scatter.y) ?: 0.0)
    }
    val acrossScale = dots.maxOfOrNull { abs(it.across) } ?: 0.0
    val upwardScale = dots.maxOfOrNull { abs(it.upward) } ?: 0.0
    NessieScatterChart(
        definition.presentation.title,
        dots,
        acrossTitle = dataset.column(scatter.x)?.label ?: scatter.x,
        upwardTitle = dataset.column(scatter.y)?.label ?: scatter.y,
        tone = dashboardMarkTone(definition.presentation.tone),
        acrossFormat = { session.dashboardAxisNumber(it, definition.format, acrossScale) },
        upwardFormat = { session.dashboardAxisNumber(it, definition.format, upwardScale) },
    )
    DashboardEntryList(session, points.size, besideChart = true) { index ->
        val row = points[index]
        NessieDataRow(
            name(index),
            cells = listOf(scatter.x, scatter.y).map { key ->
                NessieDataCell(
                    dataset.column(key)?.label ?: key, session.dashboardCellText(row.opt(key), definition.format),
                )
            },
        )
    }
}

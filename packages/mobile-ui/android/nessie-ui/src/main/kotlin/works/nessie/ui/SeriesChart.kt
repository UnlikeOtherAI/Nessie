package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.roundToInt

enum class NessieSeriesShape { Line, Area, Column }

enum class NessieSeriesCurve { Linear, Smooth, Step }

/**
 * Lines, areas or columns over one ordered axis. A press reads a place's values out, and each place is an
 * element of its own for TalkBack. [domain] fixes the axis, such as 0 to 100. [positions] places each
 * category at a fraction of the width, for readings that are not evenly spaced in time.
 * `placeNames` names each category in full for what is read out, where the axis name is short.
 */
@Composable
fun NessieSeriesChart(
    label: String,
    categories: List<String>,
    series: List<NessieChartSeries>,
    modifier: Modifier = Modifier,
    shape: NessieSeriesShape = NessieSeriesShape.Column,
    curve: NessieSeriesCurve = NessieSeriesCurve.Linear,
    stacked: Boolean = false,
    domain: ClosedFloatingPointRange<Double>? = null,
    positions: List<Double>? = null,
    format: (Double) -> String = ::chartNumber,
    axisFormat: ((Double) -> String)? = null,
    placeNames: List<String>? = null,
) {
    val layers = chartLayers(series.map { it.values }, categories.size, stacked && shape != NessieSeriesShape.Line)
    if (layers.none { layer -> layer.top.any { it != null } }) return
    val ticks = domain?.let { listOf(it.start, (it.start + it.endInclusive) / 2, it.endInclusive) }
        ?: chartTicks(layers.flatMap { it.top.filterNotNull() })
    val across = positions?.takeIf { it.size == categories.size } ?: chartAcross(categories.size, shape)
    var picked by remember { mutableStateOf<Int?>(null) }
    val reading: (Int) -> String = { place ->
        val values = series.mapNotNull { line ->
            line.values.getOrNull(place)?.takeIf { it.isFinite() }?.let {
                if (series.size == 1) format(it) else "${line.label} ${format(it)}"
            }
        }
        "${placeNames?.getOrNull(place) ?: categories[place]}: ${values.joinToString(", ").ifEmpty { "—" }}"
    }
    Column(
        modifier.fillMaxWidth().semantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        // A time axis and its values read left to right in every language.
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                Column(Modifier.height(plotHeight), verticalArrangement = Arrangement.SpaceBetween) {
                    for (tick in ticks.asReversed()) {
                        NessieText(
                            (axisFormat ?: format)(tick), role = NessieTextRole.Micro,
                            color = NessieColorRole.InkSubtle, maxLines = 1,
                        )
                    }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
                    val press by rememberUpdatedState<(Double) -> Unit> { fraction ->
                        val place = chartNearest(fraction, across)
                        picked = if (place == picked) null else place
                    }
                    Box(Modifier.fillMaxWidth().height(plotHeight)) {
                        val palette = LocalNessiePalette.current
                        val tones = series.map { palette.chartColor(it.tone) }
                        Canvas(Modifier.fillMaxSize().pointerInput(Unit) {
                            detectTapGestures { press((it.x / size.width).toDouble()) }
                        }) {
                            val low = ticks.first()
                            val high = ticks.last()
                            fun y(value: Double) = chartPosition(value, low, high).toFloat() * size.height
                            for (tick in ticks) {
                                drawLine(palette.divider, Offset(0f, y(tick)), Offset(size.width, y(tick)))
                            }
                            picked?.let { place ->
                                val x = across.getOrNull(place)?.toFloat() ?: return@let
                                drawLine(
                                    palette.borderStrong, Offset(x * size.width, 0f),
                                    Offset(x * size.width, size.height),
                                )
                            }
                            if (shape == NessieSeriesShape.Column) {
                                chartColumns(layers, tones, across, stacked, ::y)
                            } else {
                                chartLines(layers, tones, across, shape, curve, stacked, ::y)
                            }
                        }
                        // One element per place, so TalkBack can be walked along the axis.
                        Row(Modifier.fillMaxSize()) {
                            categories.indices.forEach { place ->
                                Box(Modifier.weight(1f).fillMaxHeight()
                                    .semantics { contentDescription = reading(place) })
                            }
                        }
                    }
                    ChartAxisNames(categories, across, shape, isEven = positions == null)
                }
            }
        }
        if (series.size > 1) NessieChartLegend(series.map { NessieChartKey(it.label, it.tone) })
        picked?.takeIf { it < categories.size }?.let { NessieText(reading(it), role = NessieTextRole.Caption) }
    }
}

private val plotHeight = NessieSpace.s40 * 4

/** A value written as short as it can be, for a host with no format of its own. */
internal fun chartNumber(value: Double): String =
    if (value == Math.rint(value) && kotlin.math.abs(value) < 1e15) value.toLong().toString() else value.toString()

/** Each category's place across the plot. */
private fun chartAcross(count: Int, shape: NessieSeriesShape): List<Double> = List(count) {
    when {
        shape == NessieSeriesShape.Column -> (it + 0.5) / count
        count == 1 -> 0.5
        else -> it.toDouble() / (count - 1)
    }
}

/** A name stands under its own place. A few columns share the width and shorten a name that is too long. */
@Composable
private fun ChartAxisNames(
    categories: List<String>, across: List<Double>, shape: NessieSeriesShape, isEven: Boolean,
) {
    val slots = chartLabelSlots(categories.size, if (shape == NessieSeriesShape.Column) 6 else 4)
    if (shape == NessieSeriesShape.Column && isEven && slots.size == categories.size) {
        Row(Modifier.fillMaxWidth()) { slots.forEach { ChartName(categories[it], Modifier.weight(1f)) } }
        return
    }
    val content = @Composable { slots.forEach { ChartName(categories[it]) } }
    Layout(content, Modifier.fillMaxWidth()) { names, room ->
        val drawn = names.map { it.measure(room.copy(minWidth = 0, minHeight = 0)) }
        val edge = if (shape == NessieSeriesShape.Column) 0f else NessieSpace.s4.toPx()
        val starts = chartNameStarts(
            slots.map { edge + across[it] * (room.maxWidth - edge * 2) }, drawn.map { it.width.toDouble() },
            room.maxWidth.toDouble(), NessieSpace.s8.toPx().toDouble(),
        )
        layout(room.maxWidth, drawn.maxOfOrNull { it.height } ?: 0) {
            drawn.forEachIndexed { index, name -> starts[index]?.let { name.place(it.roundToInt(), 0) } }
        }
    }
}

@Composable
private fun ChartName(name: String, modifier: Modifier = Modifier) = NessieText(
    name, modifier, role = NessieTextRole.Micro, color = NessieColorRole.InkSubtle, maxLines = 1,
    textAlign = TextAlign.Center,
)

private fun DrawScope.chartColumns(
    layers: List<ChartLayer>, tones: List<androidx.compose.ui.graphics.Color>, across: List<Double>,
    stacked: Boolean, y: (Double) -> Float,
) {
    val group = size.width / across.size
    val beside = if (stacked) 1 else layers.size
    val bar = minOf(group * 0.7f / beside, NessieSpace.s24.toPx())
    layers.forEachIndexed { index, layer ->
        layer.top.forEachIndexed { place, value ->
            if (value == null) return@forEachIndexed
            val start = across[place].toFloat() * size.width - bar * beside / 2 + if (stacked) 0f else bar * index
            val from = y(layer.base[place])
            val to = y(value)
            drawRect(tones[index], Offset(start, minOf(from, to)), Size(bar, kotlin.math.abs(to - from)))
        }
    }
}

private fun DrawScope.chartLines(
    layers: List<ChartLayer>, tones: List<androidx.compose.ui.graphics.Color>, across: List<Double>,
    shape: NessieSeriesShape, curve: NessieSeriesCurve, stacked: Boolean, y: (Double) -> Float,
) {
    val dot = NessieSpace.s4.toPx()
    fun x(place: Int) = dot + across[place].toFloat() * (size.width - dot * 2)
    layers.forEachIndexed { index, layer ->
        for (run in chartRuns(layer.top)) {
            val top = run.map { Offset(x(it), y(layer.top[it] ?: 0.0)) }
            if (run.size == 1) {
                drawCircle(tones[index], dot, top.first())
                continue
            }
            val line = Path().apply { moveTo(top.first().x, top.first().y) }
            chartTrace(line, top, curve)
            if (shape == NessieSeriesShape.Area) {
                val area = Path().apply { addPath(line) }
                val base = run.asReversed().map { Offset(x(it), y(layer.base[it])) }
                area.lineTo(base.first().x, base.first().y)
                chartTrace(area, base, curve)
                area.close()
                drawPath(area, tones[index], alpha = if (stacked) 0.28f else 0.22f)
            }
            drawPath(line, tones[index], style = Stroke(NessieSpace.s2.toPx(), cap = StrokeCap.Round))
        }
        // One series ends in a dot, so the eye lands on “now”.
        val last = layer.top.lastOrNull()
        if (layers.size == 1 && last != null) drawCircle(tones[index], dot, Offset(x(across.lastIndex), y(last)))
    }
}

/** Continues a path, which stands on the first point, straight, in steps or as a smooth curve. */
internal fun chartTrace(path: Path, points: List<Offset>, curve: NessieSeriesCurve) {
    val slopes = if (curve == NessieSeriesCurve.Smooth) chartSlopes(points) else emptyList()
    for (index in 1 until points.size) {
        val from = points[index - 1]
        val to = points[index]
        when (curve) {
            NessieSeriesCurve.Step -> {
                val middle = (from.x + to.x) / 2
                path.lineTo(middle, from.y)
                path.lineTo(middle, to.y)
                path.lineTo(to.x, to.y)
            }
            NessieSeriesCurve.Smooth -> {
                val third = (to.x - from.x) / 3
                path.cubicTo(
                    from.x + third, from.y + third * slopes[index - 1],
                    to.x - third, to.y - third * slopes[index], to.x, to.y,
                )
            }
            NessieSeriesCurve.Linear -> path.lineTo(to.x, to.y)
        }
    }
}

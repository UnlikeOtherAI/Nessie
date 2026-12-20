package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription

data class NessieTrendPoint(val label: String, val values: List<Double?>)
data class NessieTrendSeries(val label: String, val tone: NessieTone)

/** Position measured from the top of a zero-inclusive numeric axis. */
internal fun trendScale(values: List<Double>): (Double) -> Double {
    val high = maxOf(values.maxOrNull() ?: 0.0, 0.0)
    val low = minOf(values.minOrNull() ?: 0.0, 0.0)
    val magnitude = maxOf(high, -low).takeIf { it > 0 } ?: 1.0
    val top = high / magnitude
    val extent = top - low / magnitude
    return { value -> if (extent == 0.0) 1.0 else (top - value / magnitude) / extent }
}

/** Supply the same values in a readable table or list alongside the chart. */
@Composable
fun NessieTrendChart(
    label: String,
    series: List<NessieTrendSeries>,
    points: List<NessieTrendPoint>,
    modifier: Modifier = Modifier,
) {
    val values = points.flatMap { it.values.take(series.size) }.filterNotNull().filter { it.isFinite() }
    if (values.isEmpty() || series.isEmpty()) return
    val position = trendScale(values)
    val palette = LocalNessiePalette.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        Canvas(Modifier.fillMaxWidth().height(NessieSpace.s40 * 3)
            .clearAndSetSemantics { contentDescription = label }) {
            val group = size.width / points.size
            val bar = group / (series.size + 1)
            val baseline = position(0.0).toFloat() * size.height
            drawLine(palette.divider, Offset(0f, baseline), Offset(size.width, baseline))
            points.forEachIndexed { index, point ->
                series.forEachIndexed seriesLoop@{ seriesIndex, item ->
                    val value = point.values.getOrNull(seriesIndex)?.takeIf { it.isFinite() }
                        ?: return@seriesLoop
                    val y = position(value).toFloat() * size.height
                    drawRect(palette.toneFill(item.tone),
                        Offset(index * group + (seriesIndex + 0.5f) * bar, minOf(y, baseline)),
                        Size(bar, kotlin.math.abs(y - baseline)))
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            NessieText(points.first().label, role = NessieTextRole.Caption, modifier = Modifier.weight(1f))
            if (points.size > 1) NessieText(points.last().label, role = NessieTextRole.Caption,
                modifier = Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.End)
        }
        for (item in series) NessieText(item.label, role = NessieTextRole.CaptionStrong,
            tint = palette.toneFill(item.tone))
    }
}

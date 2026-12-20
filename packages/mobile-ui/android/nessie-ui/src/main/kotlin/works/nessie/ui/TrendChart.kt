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

@Composable
fun NessieTrendChart(
    label: String,
    series: List<NessieTrendSeries>,
    points: List<NessieTrendPoint>,
    modifier: Modifier = Modifier,
) {
    val values = points.flatMap { it.values.take(series.size) }.filterNotNull().filter { it.isFinite() }
    if (values.isEmpty() || series.isEmpty()) return
    val high = maxOf(values.max(), 0.0)
    val low = minOf(values.min(), 0.0)
    val extent = (high - low).takeIf { it > 0 } ?: 1.0
    val palette = LocalNessiePalette.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        Canvas(Modifier.fillMaxWidth().height(NessieSpace.s40 * 3)
            .clearAndSetSemantics { contentDescription = label }) {
            val group = size.width / points.size
            val bar = group / (series.size + 1)
            val baseline = (high / extent).toFloat() * size.height
            drawLine(palette.divider, Offset(0f, baseline), Offset(size.width, baseline))
            points.forEachIndexed { index, point ->
                series.forEachIndexed seriesLoop@{ seriesIndex, item ->
                    val value = point.values.getOrNull(seriesIndex)?.takeIf { it.isFinite() }
                        ?: return@seriesLoop
                    val y = ((high - value) / extent).toFloat() * size.height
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
        for (item in series) NessieText(item.label, role = NessieTextRole.CaptionStrong, tint = palette.toneFill(item.tone))
    }
}

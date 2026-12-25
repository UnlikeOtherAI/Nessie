package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription

/**
 * The run of one number without axes: a line, the area under it and a dot on the last value.
 * [label] says what it shows, with the ends in words.
 */
@Composable
fun NessieSparkline(
    label: String,
    values: List<Double>,
    modifier: Modifier = Modifier,
    tone: NessieChartTone = NessieChartTone.Series(0),
) {
    val finite = values.filter { it.isFinite() }
    if (finite.size < 2) return
    val color = LocalNessiePalette.current.chartColor(tone)
    Canvas(modifier.fillMaxWidth().height(NessieSpace.s40).clearAndSetSemantics { contentDescription = label }) {
        val low = finite.min()
        val extent = finite.max() - low
        val edge = NessieSpace.s4.toPx()
        val points = finite.mapIndexed { index, value ->
            // A flat series is a level line through the middle, not one along the floor.
            val share = if (extent > 0) ((value - low) / extent).toFloat() else 0.5f
            Offset(
                edge + index.toFloat() / (finite.size - 1) * (size.width - edge * 2),
                size.height - edge - share * (size.height - edge * 2),
            )
        }
        val line = Path().apply { moveTo(points.first().x, points.first().y) }
        chartTrace(line, points, NessieSeriesCurve.Linear)
        val area = Path().apply {
            addPath(line)
            lineTo(points.last().x, size.height)
            lineTo(points.first().x, size.height)
            close()
        }
        drawPath(area, color, alpha = 0.12f)
        drawPath(line, color, style = Stroke(NessieSpace.s2.toPx(), join = StrokeJoin.Round))
        drawCircle(color, edge, points.last())
    }
}

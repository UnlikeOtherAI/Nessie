package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription

/**
 * A half ring filled to the share of a target reached. [value] sits inside it and [caption] under it.
 * [ratio] runs from 0 to 1; null draws the empty ring, for no target.
 */
@Composable
fun NessieGauge(
    label: String,
    ratio: Double?,
    value: String,
    caption: String,
    modifier: Modifier = Modifier,
    tone: NessieChartTone = NessieChartTone.Series(0),
) {
    val palette = LocalNessiePalette.current
    val color = palette.chartColor(tone)
    Box(
        modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "$label, $value, $caption" },
        contentAlignment = Alignment.BottomCenter,
    ) {
        Canvas(Modifier.width(NessieSpace.s40 * 4).height(NessieSpace.s40 * 2 + NessieSpace.s8)) {
            val stroke = Stroke(NessieSpace.s8.toPx(), cap = StrokeCap.Round)
            val inset = stroke.width / 2
            val square = Size(size.width - inset * 2, size.width - inset * 2)
            val corner = Offset(inset, size.height - inset - square.height / 2)
            drawArc(palette.divider, 180f, 180f, false, corner, square, style = stroke)
            if (ratio != null && ratio > 0) {
                drawArc(color, 180f, (180 * ratio.coerceAtMost(1.0)).toFloat(), false, corner, square, style = stroke)
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            NessieText(value, role = NessieTextRole.Title, maxLines = 1)
            NessieText(caption, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        }
    }
}

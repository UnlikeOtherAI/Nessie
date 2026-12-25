package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription

/** One part of a whole. [text] is its value as a person reads it. */
data class NessieChartSlice(val label: String, val value: Double, val text: String, val tone: NessieChartTone)

/** A ring of parts with the total at its centre and every part named with its value underneath. */
@Composable
fun NessieDonutChart(
    label: String,
    slices: List<NessieChartSlice>,
    total: String,
    totalCaption: String,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNessiePalette.current
    val tones = slices.map { palette.chartColor(it.tone) }
    val sectors = chartSectors(slices.map { it.value })
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        Box(
            Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "$label, $totalCaption $total" },
            contentAlignment = Alignment.Center,
        ) {
            Canvas(Modifier.size(NessieSpace.s40 * 4)) {
                val width = size.minDimension * 0.17f
                val gap = if (slices.size > 1) 1.5 else 0.0
                sectors.forEachIndexed { index, (start, sweep) ->
                    if (sweep <= 0) return@forEachIndexed
                    drawArc(
                        tones[index], (start - 90).toFloat(), maxOf(sweep - gap, 0.5).toFloat(), useCenter = false,
                        topLeft = Offset(width / 2, width / 2),
                        size = Size(size.width - width, size.height - width), style = Stroke(width),
                    )
                }
            }
            Column(Modifier.padding(NessieSpace.s32), horizontalAlignment = Alignment.CenterHorizontally) {
                NessieText(total, role = NessieTextRole.Title, maxLines = 1)
                NessieText(totalCaption, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
        }
        NessieChartLegend(slices.map { NessieChartKey(it.label, it.tone, it.text) })
    }
}

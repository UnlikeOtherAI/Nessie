package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.hypot

/** One point: its place on the two axes and what it is. */
data class NessieScatterPoint(val label: String, val across: Double, val upward: Double)

/** Points on two numeric axes. A press reads the nearest point out; each is an element for TalkBack. */
@Composable
fun NessieScatterChart(
    label: String,
    points: List<NessieScatterPoint>,
    acrossTitle: String,
    upwardTitle: String,
    modifier: Modifier = Modifier,
    tone: NessieChartTone = NessieChartTone.Series(0),
    acrossFormat: (Double) -> String = ::chartNumber,
    upwardFormat: (Double) -> String = ::chartNumber,
) {
    if (points.isEmpty()) return
    val across = chartTicks(points.map { it.across })
    val upward = chartTicks(points.map { it.upward })
    var picked by remember { mutableStateOf<Int?>(null) }
    val reading: (Int) -> String = {
        val point = points[it]
        "${point.label}: $acrossTitle ${acrossFormat(point.across)}, $upwardTitle ${upwardFormat(point.upward)}"
    }
    val palette = LocalNessiePalette.current
    val color = palette.chartColor(tone)
    val height = NessieSpace.s40 * 4
    Column(
        modifier.fillMaxWidth().semantics { contentDescription = label },
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        ScatterNote(upwardTitle)
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                Column(Modifier.height(height), verticalArrangement = Arrangement.SpaceBetween) {
                    ScatterNote(upwardFormat(upward.last()))
                    ScatterNote(upwardFormat(upward.first()))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
                    fun place(point: NessieScatterPoint, width: Float, tall: Float, radius: Float) = Offset(
                        radius + (1 - chartPosition(point.across, across.first(), across.last())).toFloat() *
                            (width - radius * 2),
                        radius + chartPosition(point.upward, upward.first(), upward.last()).toFloat() *
                            (tall - radius * 2),
                    )
                    val press by rememberUpdatedState<(Offset, Float, Float, Float) -> Unit> { at, width, tall, r ->
                        val nearest = points.indices.minByOrNull {
                            val spot = place(points[it], width, tall, r)
                            hypot(spot.x - at.x, spot.y - at.y)
                        }
                        picked = if (nearest == picked) null else nearest
                    }
                    Box(Modifier.fillMaxWidth().height(height)) {
                        Canvas(Modifier.fillMaxSize().pointerInput(Unit) {
                            detectTapGestures {
                                press(it, size.width.toFloat(), size.height.toFloat(), NessieSpace.s4.toPx())
                            }
                        }) {
                            val radius = NessieSpace.s4.toPx()
                            drawLine(palette.divider, Offset(0f, 0f), Offset(0f, size.height))
                            drawLine(palette.divider, Offset(0f, size.height), Offset(size.width, size.height))
                            points.forEachIndexed { index, point ->
                                val spot = place(point, size.width, size.height, radius)
                                val dot = if (index == picked) radius * 1.75f else radius
                                drawCircle(color, dot, spot)
                                drawCircle(palette.surface, dot, spot, style = Stroke(NessieSize.borderWidth.toPx()))
                            }
                        }
                        // One element per point for TalkBack; a press lands on the drawing underneath.
                        Column {
                            points.indices.forEach { index ->
                                Box(Modifier.size(1.dp).semantics { contentDescription = reading(index) })
                            }
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        ScatterNote(acrossFormat(across.first()))
                        ScatterNote(acrossTitle)
                        ScatterNote(acrossFormat(across.last()))
                    }
                }
            }
        }
        picked?.takeIf { it < points.size }?.let { NessieText(reading(it), role = NessieTextRole.Caption) }
    }
}

@Composable
private fun ScatterNote(text: String) =
    NessieText(text, role = NessieTextRole.Micro, color = NessieColorRole.InkSubtle)

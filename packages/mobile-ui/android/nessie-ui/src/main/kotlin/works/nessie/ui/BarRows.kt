package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription

/**
 * Horizontal bars, a row for each category, with every value written out. Several series sit under one
 * another or end to end; values below zero run the other way.
 */
@Composable
fun NessieBarRows(
    categories: List<String>,
    series: List<NessieChartSeries>,
    modifier: Modifier = Modifier,
    stacked: Boolean = false,
    format: (Double) -> String = ::chartNumber,
) {
    val layers = chartLayers(series.map { it.values }, categories.size, stacked)
    val ends = layers.flatMap { it.top.filterNotNull() }
    val low = minOf(ends.minOrNull() ?: 0.0, 0.0)
    val high = maxOf(ends.maxOrNull() ?: 0.0, 0.0)
    fun text(place: Int, index: Int) =
        series[index].values.getOrNull(place)?.takeIf { it.isFinite() }?.let(format) ?: "—"
    val widest = categories.indices.flatMap { place -> series.indices.map { text(place, it) } }
        .maxByOrNull { it.length }.orEmpty()
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        if (series.size > 1) NessieChartLegend(series.map { NessieChartKey(it.label, it.tone) })
        categories.forEachIndexed { place, name ->
            val words = series.indices.joinToString(", ") {
                if (series.size == 1) text(place, it) else "${series[it].label} ${text(place, it)}"
            }
            Column(
                Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "$name: $words" },
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
            ) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                    NessieText(
                        name, Modifier.weight(1f), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted,
                    )
                    if (series.size == 1) {
                        NessieText(text(place, 0), role = NessieTextRole.CaptionStrong, tabularNumbers = true)
                    }
                }
                if (stacked) {
                    BarTrack(series, layers, series.indices.toList(), place, low, high, Modifier.fillMaxWidth())
                    if (series.size > 1) {
                        NessieText(
                            series.indices.joinToString(" · ") { "${series[it].label} ${text(place, it)}" },
                            role = NessieTextRole.Micro, color = NessieColorRole.InkSubtle,
                        )
                    }
                } else {
                    series.indices.forEach { index ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            BarTrack(series, layers, listOf(index), place, low, high, Modifier.weight(1f))
                            if (series.size > 1) {
                                // As wide as the longest value of all, so that every track has one length.
                                Box(contentAlignment = Alignment.CenterEnd) {
                                    NessieText(
                                        widest, Modifier.alpha(0f), role = NessieTextRole.Micro, tabularNumbers = true,
                                    )
                                    NessieText(text(place, index), role = NessieTextRole.Micro, tabularNumbers = true)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BarTrack(
    series: List<NessieChartSeries>, layers: List<ChartLayer>, shown: List<Int>, place: Int, low: Double,
    high: Double, modifier: Modifier,
) {
    val palette = LocalNessiePalette.current
    val tones = series.map { palette.chartColor(it.tone) }
    Canvas(modifier.height(NessieSpace.s8).clip(RoundedCornerShape(NessieRadius.full))) {
        drawRect(palette.surfaceSunken)
        for (index in shown) {
            val top = layers[index].top[place] ?: continue
            val (start, length) = chartBar(layers[index].base[place], top, low, high)
            drawRect(
                tones[index], Offset(start.toFloat() * size.width, 0f),
                Size(length.toFloat() * size.width, size.height),
            )
        }
    }
}

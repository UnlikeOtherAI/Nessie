package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics

/** What colours a mark: its place among the series, a status, or the rest folded together. */
sealed interface NessieChartTone {
    data class Series(val index: Int) : NessieChartTone
    data class Status(val tone: NessieTone) : NessieChartTone
    data object Other : NessieChartTone
}

/** Past the twelfth series the colours come round again; names and values still tell them apart. */
internal fun NessiePalette.chartColor(tone: NessieChartTone): Color = when (tone) {
    is NessieChartTone.Series -> {
        val colors = if (isDark) NessieSeriesColors.dark else NessieSeriesColors.light
        colors[tone.index.mod(colors.size)]
    }
    is NessieChartTone.Status -> toneFill(tone.tone)
    NessieChartTone.Other -> if (isDark) NessieSeriesColors.darkOther else NessieSeriesColors.lightOther
}

/** One named series: a value, or a gap, for each category. */
data class NessieChartSeries(val label: String, val tone: NessieChartTone, val values: List<Double?>)

internal data class NessieChartKey(val label: String, val tone: NessieChartTone, val value: String? = null)

/** What each colour stands for, in words. */
@Composable
internal fun NessieChartLegend(keys: List<NessieChartKey>) {
    val palette = LocalNessiePalette.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        for (key in keys) {
            Row(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(NessieSize.dot).background(palette.chartColor(key.tone), CircleShape))
                NessieText(
                    key.label, Modifier.weight(1f), role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted,
                )
                if (key.value != null) {
                    NessieText(
                        key.value, Modifier.padding(start = NessieSpace.s8), role = NessieTextRole.CaptionStrong,
                        tabularNumbers = true,
                    )
                }
            }
        }
    }
}

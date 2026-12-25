package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// The arithmetic of the charts, the same in the three halves and tested on its own.

private val STEPS = listOf(1.0, 2.0, 2.5, 5.0, 10.0)
private const val SLACK = 1e-9

/** Round steps from the lowest value to the highest, always with zero in the range. */
internal fun chartTicks(values: List<Double>, count: Int = 4): List<Double> {
    val finite = values.filter { it.isFinite() }
    val low = min(finite.minOrNull() ?: 0.0, 0.0)
    var high = max(finite.maxOrNull() ?: 0.0, 0.0)
    if (high == low) high = low + 1
    val raw = high / count - low / count
    if (!raw.isFinite() || raw <= 0) return listOf(low, high)
    val magnitude = 10.0.pow(floor(log10(raw)))
    val step = (STEPS.firstOrNull { it * magnitude >= raw * 0.999 } ?: 10.0) * magnitude
    val first = floor(low / step + SLACK).toInt()
    val last = ceil(high / step - SLACK).toInt()
    return (first..last).map { it * step }
}

/** Position measured from the top of an axis running from the first tick to the last. */
internal fun chartPosition(value: Double, low: Double, high: Double): Double {
    val scale = maxOf(abs(low), abs(high), 1.0)
    val extent = high / scale - low / scale
    return if (extent == 0.0) 1.0 else (high / scale - value / scale) / extent
}

/** Where one series starts and ends at each place. */
internal data class ChartLayer(val base: List<Double>, val top: List<Double?>)

/** Stacked series sit on the ones before them; a missing value adds nothing. */
internal fun chartLayers(series: List<List<Double?>>, count: Int, stacked: Boolean): List<ChartLayer> {
    val totals = DoubleArray(count)
    return series.map { values ->
        val base = List(count) { if (stacked) totals[it] else 0.0 }
        val top = List(count) { place ->
            values.getOrNull(place)?.takeIf { it.isFinite() }?.let { base[place] + it }
        }
        if (stacked) top.forEachIndexed { place, value -> if (value != null) totals[place] = value }
        ChartLayer(base, top)
    }
}

/** The unbroken runs of a series: points either side of a gap are not joined. */
internal fun chartRuns(values: List<Double?>): List<List<Int>> {
    val runs = mutableListOf(mutableListOf<Int>())
    values.forEachIndexed { place, value -> if (value != null) runs.last().add(place) else runs.add(mutableListOf()) }
    return runs.filter { it.isNotEmpty() }
}

/** Fritsch–Carlson slopes: a smooth curve that never overshoots its own points. */
internal fun chartSlopes(points: List<Offset>): List<Float> {
    if (points.size < 2) return points.map { 0f }
    val secants = points.zipWithNext { from, to -> if (to.x == from.x) 0f else (to.y - from.y) / (to.x - from.x) }
    return points.indices.map { index ->
        val before = secants[max(index - 1, 0)]
        val after = secants[min(index, secants.size - 1)]
        if (before * after <= 0) 0f else 2 * before * after / (before + after)
    }
}

/** Which places of an axis are named: all of them when there is room, else the ends and evenly between. */
internal fun chartLabelSlots(count: Int, limit: Int): List<Int> =
    if (count <= limit || limit <= 1) (0 until count).toList()
    else (0 until limit).map { it * (count - 1) / (limit - 1) }

/** Where each name starts under the place it is centred on, kept inside the axis. The ends come first; one that
 * would touch a name already there has none. */
internal fun chartNameStarts(centres: List<Double>, widths: List<Double>, across: Double, gap: Double): List<Double?> {
    val starts = centres.zip(widths) { centre, width -> (centre - width / 2).coerceIn(0.0, max(across - width, 0.0)) }
    val end = starts.lastOrNull() ?: return emptyList()
    var edge = Double.NEGATIVE_INFINITY
    return starts.mapIndexed { index, start ->
        val fits = index == starts.lastIndex || index == 0 || start + widths[index] + gap <= end
        if (start < edge || !fits) return@mapIndexed null
        edge = start + widths[index] + gap
        start
    }
}

/** The place closest to a fraction across the plot. */
internal fun chartNearest(fraction: Double, positions: List<Double>): Int? =
    positions.indices.minByOrNull { abs(positions[it] - fraction) }

/** One horizontal bar as fractions of the track: where it starts and how long it is. */
internal fun chartBar(base: Double, value: Double, low: Double, high: Double): Pair<Double, Double> {
    val extent = high - low
    if (extent <= 0) return 0.0 to 0.0
    val from = (base - low) / extent
    val to = (value - low) / extent
    return min(from, to) to abs(to - from)
}

/** Each slice's start and sweep in degrees, clockwise from the top. Nothing below zero is a slice. */
internal fun chartSectors(values: List<Double>): List<Pair<Double, Double>> {
    val sizes = values.map { if (it.isFinite() && it > 0) it else 0.0 }
    val total = sizes.sum()
    var start = 0.0
    return sizes.map { size ->
        val sweep = if (total > 0) size / total * 360 else 0.0
        (start to sweep).also { start += sweep }
    }
}

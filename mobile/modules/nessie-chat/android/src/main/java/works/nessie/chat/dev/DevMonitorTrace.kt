package works.nessie.chat

/** One reading of a computer's history; `at` is milliseconds since the epoch. */
internal data class DevMonitorSample(val at: Long, val cpu: Double?, val gpu: Double?)

/** The last minute of readings on a shared time scale: where each sits across the chart, and its values. */
internal data class DevMonitorTrace(
    val times: List<Long>, val positions: List<Double>, val cpu: List<Double?>, val gpu: List<Double?>,
)

/** Readings more than seven seconds apart are not joined, as on the web: an empty place goes between them. */
internal fun devMonitorTrace(samples: List<DevMonitorSample>): DevMonitorTrace {
    val placed = mutableListOf<DevMonitorSample>()
    for (sample in samples) {
        val previous = placed.lastOrNull()
        if (previous != null && sample.at - previous.at > 7_000) {
            placed += DevMonitorSample(previous.at + (sample.at - previous.at) / 2, null, null)
        }
        placed += sample
    }
    val end = samples.lastOrNull()?.at ?: 0L
    return DevMonitorTrace(
        placed.map { it.at },
        placed.map { maxOf(0.0, 1 + (it.at - end) / 60_000.0) },
        placed.map { it.cpu },
        placed.map { it.gpu },
    )
}

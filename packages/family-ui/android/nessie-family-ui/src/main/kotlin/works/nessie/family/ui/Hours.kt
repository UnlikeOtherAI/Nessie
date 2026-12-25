package works.nessie.family.ui

/**
 * Where a day's entries stand in a grid of hours. The same arithmetic is in `hours.ts` and
 * `Hours.swift`; `tests/hours.json` holds the cases all three are checked with.
 */
object FamHourMath {
    /** An entry in minutes from the day's midnight. */
    data class Span(val key: String, val start: Int, val end: Int)

    /** `lane` of `lanes` side by side. */
    data class Place(val key: String, val start: Int, val end: Int, val lane: Int = 0, val lanes: Int = 1)

    const val DAY = 24 * 60

    /** Anything shorter is drawn this long, so its words fit on one line. */
    const val SHORTEST = 30

    private const val FIRST_HOUR = 8
    private const val LAST_HOUR = 20
    private const val FEWEST_HOURS = 3

    /**
     * Entries that overlap stand side by side: each takes the first lane that is free, and a run of
     * overlapping entries shares one number of lanes.
     */
    fun place(spans: List<Span>): List<Place> {
        val sorted = spans.map { span ->
            val start = span.start.coerceIn(0, DAY - SHORTEST)
            Place(span.key, start, maxOf(minOf(span.end, DAY), start + SHORTEST))
        }.sortedWith(compareBy<Place> { it.start }.thenByDescending { it.end })
        val placed = mutableListOf<Place>()
        var run = mutableListOf<Place>()
        val lanes = mutableListOf<Int>()
        fun settle() {
            placed += run.map { it.copy(lanes = lanes.size) }
            run = mutableListOf()
            lanes.clear()
        }
        for (entry in sorted) {
            if (lanes.all { it <= entry.start }) settle()
            val free = lanes.indexOfFirst { it <= entry.start }
            val lane = if (free < 0) lanes.size else free
            if (free < 0) lanes += entry.end else lanes[free] = entry.end
            run += entry.copy(lane = lane)
        }
        settle()
        return placed
    }

    /**
     * The whole hours to draw: 8 to 20, and wider when something starts earlier or ends later. `now`, in
     * minutes, is given when today is drawn alone: the hours then open at the present one, so an empty
     * morning is not what an afternoon shows.
     */
    fun shown(spans: List<Span>, now: Int? = null): IntRange {
        val places = place(spans)
        val present = (now ?: 0) / 60
        val end = maxOf(LAST_HOUR, present + 1)
        val open = minOf(maxOf(FIRST_HOUR, present), end - FEWEST_HOURS)
        val from = places.minOfOrNull { it.start / 60 } ?: open
        val last = places.maxOfOrNull { (it.end + 59) / 60 } ?: end
        return minOf(from, open) until maxOf(last, end)
    }
}

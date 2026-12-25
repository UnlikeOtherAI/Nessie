package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size

/** [room] is extra width kept free for an arrow from the box to itself. */
internal class DiagramItem(val id: String, val size: Size, val room: Float = 0f)

internal class DiagramEdge(val link: Int, val source: String, val target: String, val label: Size = Size.Zero)

/** A place in a layer: a box, a bend of a long arrow, or the words of one. */
internal class DiagramCell(val box: Boolean, val main: Float, val cross: Float) {
    var center = 0f
    val before = mutableListOf<Int>()
    val after = mutableListOf<Int>()
}

/** An arrow between two boxes, by their places in the list. */
internal data class DiagramEnds(val from: Int, val into: Int)

/**
 * [bends] are the stretches a long arrow runs straight through; [turned] are the links laid out against their
 * own direction, to keep the picture free of circles.
 */
internal class DiagramPlaced(
    val rects: Map<String, Rect> = emptyMap(),
    val size: Size = Size.Zero,
    val bends: Map<Int, List<Pair<Offset, Offset>>> = emptyMap(),
    val labels: Map<Int, Rect> = emptyMap(),
    val turned: Set<Int> = emptySet(),
)

/**
 * One level of a diagram: boxes in layers along the arrows, with as few crossings as a few passes find.
 * `main` runs along the arrows and `cross` beside them, so the four directions share one set of rules.
 */
internal class DiagramGraph(
    private val items: List<DiagramItem>,
    private val edges: List<DiagramEdge>,
    private val direction: NessieDiagramDirection,
) {
    private val vertical = direction == NessieDiagramDirection.Downward || direction == NessieDiagramDirection.Upward
    private val backwards = direction == NessieDiagramDirection.Upward || direction == NessieDiagramDirection.Leftward

    fun place(): DiagramPlaced {
        if (items.isEmpty()) return DiagramPlaced()
        val index = items.withIndex().associate { it.value.id to it.index }
        val plain = edges.filter { it.source != it.target && it.source in index && it.target in index }
        val ends = plain.map { DiagramEnds(index.getValue(it.source), index.getValue(it.target)) }.toMutableList()
        val turned = DiagramRanks.turned(ends, items.size)
        for (edge in turned) ends[edge] = DiagramEnds(ends[edge].into, ends[edge].from)
        val pairs = mutableSetOf<DiagramEnds>()
        val lengths = ends.mapIndexed { order, end ->
            val repeated = !pairs.add(end)
            if (repeated || plain[order].label.width > 0) 2 else 1
        }
        val ranks = DiagramRanks.ranks(ends, lengths, items.size)
        val cells = items.map { item ->
            val width = item.size.width + item.room
            if (vertical) DiagramCell(true, item.size.height, width) else DiagramCell(true, width, item.size.height)
        }.toMutableList()
        val layers = List(ranks.max() + 1) { mutableListOf<Int>() }
        ranks.forEachIndexed { item, rank -> layers[rank].add(item) }
        val chains = ends.mapIndexed { order, end ->
            val chain = mutableListOf(end.from)
            val first = ranks[end.from]
            val last = ranks[end.into]
            for (rank in first + 1 until last) {
                val words = if (rank == (first + last) / 2) plain[order].label else Size.Zero
                cells.add(if (vertical) DiagramCell(false, words.height, words.width)
                    else DiagramCell(false, words.width, words.height))
                layers[rank].add(cells.lastIndex)
                chain.add(cells.lastIndex)
            }
            chain.add(end.into)
            chain.zipWithNext { before, after ->
                cells[before].after.add(after)
                cells[after].before.add(before)
            }
            chain.toList()
        }
        val ordered = DiagramRanks.ordered(layers, cells)
        DiagramRanks.spread(ordered, cells)
        return finish(cells, ordered, plain.zip(chains), turned.map { plain[it].link }.toSet())
    }

    /** Turns layers and centres into rectangles, with the first one at zero. */
    private fun finish(
        cells: List<DiagramCell>, layers: List<List<Int>>, chains: List<Pair<DiagramEdge, List<Int>>>, turned: Set<Int>,
    ): DiagramPlaced {
        val starts = DiagramRanks.starts(layers, cells)
        val layerOf = IntArray(cells.size)
        layers.forEachIndexed { rank, layer -> layer.forEach { layerOf[it] = rank } }
        val depth = layers.map { layer -> layer.maxOfOrNull { cells[it].main } ?: 0f }
        val length = starts.last() + depth.last()
        val left = cells.minOf { it.center - it.cross / 2 }
        val right = cells.maxOf { it.center + it.cross / 2 }
        fun point(main: Float, cross: Float): Offset {
            val along = if (backwards) length - main else main
            return if (vertical) Offset(cross - left, along) else Offset(along, cross - left)
        }
        fun middle(cell: Int): Offset =
            point(starts[layerOf[cell]] + depth[layerOf[cell]] / 2, cells[cell].center)
        fun around(center: Offset, size: Size) = Rect(center - Offset(size.width / 2, size.height / 2), size)
        val rects = items.withIndex().associate { it.value.id to around(middle(it.index), it.value.size) }
        val bends = mutableMapOf<Int, List<Pair<Offset, Offset>>>()
        val labels = mutableMapOf<Int, Rect>()
        for ((edge, chain) in chains) {
            val between = chain.subList(1, chain.size - 1)
            bends[edge.link] = between.map { cell ->
                val start = starts[layerOf[cell]]
                val center = cells[cell].center
                point(start, center) to point(start + depth[layerOf[cell]], center)
            }
            between.firstOrNull { cells[it].cross > 0 }?.let { labels[edge.link] = around(middle(it), edge.label) }
        }
        val size = if (vertical) Size(right - left, length) else Size(length, right - left)
        return DiagramPlaced(rects, size, bends, labels, turned)
    }

    /** The curve of one arrow between two boxes, which may stand inside the boxes this level placed. */
    fun route(edge: DiagramEdge, from: Rect, into: Rect, placed: DiagramPlaced): DiagramRoute {
        val turned = edge.link in placed.turned
        val stops = mutableListOf(side(if (turned) into else from, leaving = true))
        placed.bends[edge.link].orEmpty().forEach { stops.addAll(it.toList()) }
        stops.add(side(if (turned) from else into, leaving = false))
        if (turned) stops.reverse()
        val points = mutableListOf(stops.first())
        stops.zipWithNext { start, end ->
            val middle = (start + end) / 2f
            if (vertical) points.addAll(listOf(Offset(start.x, middle.y), Offset(end.x, middle.y), end))
            else points.addAll(listOf(Offset(middle.x, start.y), Offset(middle.x, end.y), end))
        }
        return DiagramRoute(edge.link, points, placed.labels[edge.link])
    }

    private fun side(rect: Rect, leaving: Boolean): Offset = when {
        vertical -> if (leaving != backwards) rect.bottomCenter else rect.topCenter
        else -> if (leaving != backwards) rect.centerRight else rect.centerLeft
    }
}

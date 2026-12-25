package works.nessie.ui

/** The steps of a layered layout: break circles, choose layers, order each layer, then line the layers up. */
internal object DiagramRanks {
    private val itemGap = NessieSpace.s24.value
    private val bendGap = NessieSpace.s12.value
    private val layerGap = 2 * NessieSpace.s24.value
    private const val PER_ROW = 3

    /** The arrows that would close a circle, found by walking from the first box on. */
    fun turned(ends: List<DiagramEnds>, count: Int): List<Int> {
        val leaving = ends.indices.groupBy { ends[it].from }
        val state = IntArray(count)
        val next = IntArray(count)
        val found = mutableListOf<Int>()
        for (root in 0 until count) {
            if (state[root] != 0) continue
            // Its own stack, so a long chain cannot run out of the thread's.
            val stack = mutableListOf(root)
            state[root] = 1
            while (stack.isNotEmpty()) {
                val item = stack.last()
                val edge = leaving[item].orEmpty().getOrNull(next[item]++)
                if (edge == null) {
                    state[item] = 2
                    stack.removeAt(stack.lastIndex)
                    continue
                }
                val into = ends[edge].into
                if (state[into] == 1) found.add(edge)
                else if (state[into] == 0) {
                    state[into] = 1
                    stack.add(into)
                }
            }
        }
        return found
    }

    /**
     * Each box as early as its arrows allow; a box no arrow reaches stands just before the first it points at.
     * Boxes with no arrow at all follow in rows.
     */
    fun ranks(ends: List<DiagramEnds>, lengths: List<Int>, count: Int): List<Int> {
        val ranks = IntArray(count)
        val waiting = IntArray(count)
        ends.forEach { waiting[it.into]++ }
        val leaving = ends.indices.groupBy { ends[it].from }
        val sources = (0 until count).filter { waiting[it] == 0 }
        val ready = sources.toMutableList()
        var next = 0
        while (next < ready.size) {
            val item = ready[next++]
            for (edge in leaving[item].orEmpty()) {
                val into = ends[edge].into
                ranks[into] = maxOf(ranks[into], ranks[item] + lengths[edge])
                if (--waiting[into] == 0) ready.add(into)
            }
        }
        for (item in sources) {
            leaving[item]?.let { edges -> ranks[item] = edges.minOf { ranks[ends[it].into] - lengths[it] } }
        }
        val alone = sources.filter { it !in leaving }
        val first = if (alone.size == count) 0 else ranks.max() + 1
        alone.forEachIndexed { index, item -> ranks[item] = first + index / PER_ROW }
        return ranks.toList()
    }

    /** Moves each cell towards the middle of the ones it is joined to; the order with the fewest crossings wins. */
    fun ordered(layers: List<List<Int>>, cells: List<DiagramCell>): List<List<Int>> {
        var best = layers
        var fewest = crossings(layers, cells)
        val current = layers.toMutableList()
        for (pass in 0 until 8) {
            if (fewest == 0) break
            val down = pass % 2 == 0
            val order = if (down) 1..current.lastIndex else current.lastIndex - 1 downTo 0
            for (rank in order) {
                val near = current[rank + if (down) -1 else 1].withIndex().associate { it.value to it.index }
                val row = current[rank]
                val keys = row.mapIndexed { place, cell ->
                    val joined = (if (down) cells[cell].before else cells[cell].after).mapNotNull { near[it] }
                    if (joined.isEmpty()) place.toDouble() else joined.average()
                }
                current[rank] = row.indices.sortedBy { keys[it] }.map { row[it] }
            }
            val count = crossings(current, cells)
            if (count < fewest) {
                fewest = count
                best = current.toList()
            }
        }
        return best
    }

    fun crossings(layers: List<List<Int>>, cells: List<DiagramCell>): Int = layers.zipWithNext { upper, lower ->
        val place = lower.withIndex().associate { it.value to it.index }
        val seen = mutableListOf<Int>()
        var total = 0
        for (cell in upper) {
            val targets = cells[cell].after.mapNotNull { place[it] }
            for (target in targets) total += seen.count { it > target }
            seen.addAll(targets)
        }
        total
    }.sum()

    /** Lines each layer up with its neighbours, down and up a few times, never closer than the gaps allow. */
    fun spread(layers: List<List<Int>>, cells: List<DiagramCell>) {
        for (layer in layers) settle(layer, layer.map { 0f }, cells)
        for (pass in 0 until 10) {
            val down = pass % 2 == 0
            for (layer in if (down) layers else layers.asReversed()) {
                val wanted = layer.map { id ->
                    val cell = cells[id]
                    val near = if (pass > 7) cell.before + cell.after else if (down) cell.before else cell.after
                    if (near.isEmpty()) cell.center
                    else near.sumOf { cells[it].center.toDouble() }.toFloat() / near.size
                }
                settle(layer, wanted, cells)
            }
        }
    }

    /**
     * The places closest to the wanted ones that keep the order and the gaps: neighbours that push each other
     * share the average of what they want.
     */
    private fun settle(layer: List<Int>, wanted: List<Float>, cells: List<DiagramCell>) {
        var reach = 0f
        val offsets = layer.mapIndexed { place, id ->
            if (place > 0) {
                val previous = cells[layer[place - 1]]
                val gap = if (previous.box && cells[id].box) itemGap else bendGap
                reach += (previous.cross + cells[id].cross) / 2 + gap
            }
            reach
        }
        val sums = mutableListOf<Float>()
        val counts = mutableListOf<Int>()
        for (place in layer.indices) {
            sums.add(wanted[place] - offsets[place])
            counts.add(1)
            while (sums.size > 1) {
                val last = sums.lastIndex
                if (sums[last - 1] / counts[last - 1] <= sums[last] / counts[last]) break
                sums[last - 1] += sums.removeAt(last)
                counts[last - 1] += counts.removeAt(last)
            }
        }
        var place = 0
        sums.forEachIndexed { block, sum ->
            repeat(counts[block]) {
                cells[layer[place]].center = sum / counts[block] + offsets[place]
                place++
            }
        }
    }

    /** Where each layer starts. A layer that holds only bends or words needs half the room on either side. */
    fun starts(layers: List<List<Int>>, cells: List<DiagramCell>): List<Float> {
        var reach = 0f
        return layers.mapIndexed { rank, layer ->
            if (rank > 0) {
                val boxes = listOf(layers[rank - 1], layer).all { row -> row.any { cells[it].box } }
                reach += if (boxes) layerGap else layerGap / 2
            }
            val start = reach
            reach += layer.maxOfOrNull { cells[it].main } ?: 0f
            start
        }
    }
}

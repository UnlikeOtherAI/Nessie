package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import kotlin.math.abs

/**
 * One box along a row or a column while the room is shared out: what it starts from, and the least and most it may
 * become.
 */
internal class DrawnShare(
    val place: DrawnPlace, val margin: DrawnInsets, val base: Float, val least: Float, val most: Float,
) {
    var size = asked
    val asked get() = maxOf(least, minOf(most, base))

    companion object {
        /** Shares [room] out by the boxes' own wishes to grow or shrink, none beyond its least or most. */
        fun spread(items: List<DrawnShare>, room: Float) {
            items.forEach { it.size = it.asked }
            val growing = items.fold(0f) { sum, item -> sum + item.asked } < room
            fun factor(item: DrawnShare) = if (growing) item.place.box.grow else item.place.box.shrink * item.base
            var open = items.filter {
                factor(it) > 0 && if (growing) it.base <= it.asked else it.base >= it.asked
            }
            while (open.isNotEmpty()) {
                val taken = items.fold(0f) { sum, item -> sum + if (item in open) item.base else item.size }
                val total = open.fold(0f) { sum, item -> sum + factor(item) }
                if (total <= 0) return
                // Less than one whole share leaves room over.
                val free = (room - taken) * if (growing) minOf(1f, total) else 1f
                var bent = 0f
                val low = mutableListOf<DrawnShare>()
                val high = mutableListOf<DrawnShare>()
                open.forEach { item ->
                    val aim = item.base + free * factor(item) / total
                    val value = maxOf(item.least, minOf(item.most, aim))
                    item.size = value
                    bent += value - aim
                    if (value > aim) low += item else if (value < aim) high += item
                }
                if (abs(bent) < 0.01f) return
                open = open - (if (bent > 0) low else high).toSet()
            }
        }
    }
}

// Rows

/** Returns the height of the content. */
internal fun DrawnLayout.row(place: DrawnPlace, inner: Float, room: Float?, least: Float): Float {
    val box = place.box
    val gap = box.gapAcross
    val lines = mutableListOf(mutableListOf<DrawnShare>())
    var used = 0f
    (if (box.reversed) place.flow.asReversed() else place.flow).forEach { child ->
        val asked = child.across(child.box.width, inner)
        val base = child.across(child.box.basis, inner) ?: asked ?: wanted(child, false)
        val floor = child.across(child.box.minWidth, inner)
            ?: if (child.box.clips) 0f else minOf(narrowed(child), asked ?: Float.MAX_VALUE)
        val most = child.across(child.box.maxWidth, inner) ?: Float.MAX_VALUE
        val item = DrawnShare(child, child.margins(inner), base, minOf(floor, most), most)
        val own = item.asked + item.margin.across
        if (box.wrap && lines.last().isNotEmpty() && used + own > inner + 0.01f) {
            lines += mutableListOf<DrawnShare>()
            used = 0f
        }
        lines.last() += item
        used += own + gap
    }
    val alone = lines.size == 1
    var bottom = 0f
    lines.forEachIndexed { index, line ->
        if (line.isEmpty()) return@forEachIndexed
        val around = line.fold(0f) { sum, item -> sum + item.margin.across } + gap * (line.size - 1)
        DrawnShare.spread(line, inner - around)
        if (index > 0) bottom += box.gapDown
        bottom += rowLine(place, line, bottom, inner, if (alone) room else null, if (alone) least else 0f)
    }
    return bottom
}

/** Stands one line of a row and returns how tall it is. */
private fun DrawnLayout.rowLine(
    place: DrawnPlace, line: List<DrawnShare>, top: Float, inner: Float, room: Float?, least: Float,
): Float {
    var tallest = 0f
    val base = mutableListOf<DrawnPlace>()
    val asked = line.map { item ->
        val child = item.place
        val own = height(child, item.size, room, inner)
        tallest = maxOf(tallest, (own ?: tall(child, item.size, inner)) + item.margin.down)
        if (child.standIn(place) == DrawnAlign.Baseline) {
            settle(child, item.size, own, inner)
            base += child
        }
        own
    }
    val measures = DrawnLayout.measures(base, inner)
    val depth = room ?: maxOf(least, tallest, measures.above + measures.below)
    val sizes = line.fold(0f) { sum, item -> sum + item.size + item.margin.across }
    val starts = starts(place, line, inner - sizes, across = true)
    var left = 0f
    line.forEachIndexed { index, item ->
        val child = item.place
        val margin = item.margin
        val stand = child.standIn(place)
        val free = depth - margin.down
        val sprung = child.springs(0) || child.springs(2)
        val own = asked[index]
            ?: if (stand == DrawnAlign.Stretch && !sprung) child.clampedDown(maxOf(0f, free), room, inner) else null
        settle(child, item.size, own, inner)
        val spare = free - child.size.height
        val down = margin.top + when {
            sprung -> springing(child, spare, 0, 2)
            stand == DrawnAlign.Center -> spare / 2
            stand == DrawnAlign.End -> spare
            stand == DrawnAlign.Baseline ->
                measures.above - margin.top - (child.baseline ?: (child.size.height + margin.bottom))
            else -> 0f
        }
        left += starts[index] + margin.left
        child.origin = Offset(left, top + down)
        left += child.size.width + margin.right
    }
    return depth
}

private fun DrawnPlace.standIn(place: DrawnPlace): DrawnAlign = box.stand ?: place.box.align ?: DrawnAlign.Stretch

/** What a margin that takes what is left over takes before the box. */
private fun springing(child: DrawnPlace, spare: Float, before: Int, after: Int): Float = when {
    !child.springs(before) -> 0f
    child.springs(after) -> maxOf(0f, spare) / 2
    else -> maxOf(0f, spare)
}

/** The room before each box: gaps, what `justify` shares out, and what its springing margins take. */
private fun starts(place: DrawnPlace, line: List<DrawnShare>, free: Float, across: Boolean): List<Float> {
    val box = place.box
    val before = if (across) 3 else 0
    val after = if (across) 1 else 2
    val gap = if (across) box.gapAcross else box.gapDown
    val left = free - gap * (line.size - 1)
    val springs = line.sumOf { item ->
        (if (item.place.springs(before)) 1 else 0) + if (item.place.springs(after)) 1 else 0
    }
    if (springs > 0 && left > 0) {
        val each = left / springs
        var carried = 0f
        return line.mapIndexed { index, item ->
            val start = carried + (if (item.place.springs(before)) each else 0f) + if (index > 0) gap else 0f
            carried = if (item.place.springs(after)) each else 0f
            start
        }
    }
    var first = 0f
    var between = gap
    val justify = when {
        box.reversed && box.justify == DrawnJustify.Start -> DrawnJustify.End
        box.reversed && box.justify == DrawnJustify.End -> DrawnJustify.Start
        else -> box.justify
    }
    when (justify) {
        DrawnJustify.Start -> Unit
        DrawnJustify.Center -> first = left / 2
        DrawnJustify.End -> first = left
        DrawnJustify.Between -> if (line.size > 1 && left > 0) between += left / (line.size - 1)
        DrawnJustify.Around -> {
            first = maxOf(0f, left) / line.size / 2
            between += maxOf(0f, left) / line.size
        }
        DrawnJustify.Evenly -> {
            first = maxOf(0f, left) / (line.size + 1)
            between += first
        }
    }
    return line.indices.map { if (it == 0) first else between }
}

// Columns

/** Returns the height of the content. */
internal fun DrawnLayout.column(place: DrawnPlace, inner: Float, room: Float?, least: Float): Float {
    val widths = mutableListOf<Float>()
    val items = (if (place.box.reversed) place.flow.asReversed() else place.flow).map { child ->
        val fills = child.standIn(place) == DrawnAlign.Stretch && !child.springs(1) && !child.springs(3)
        val across = width(child, inner, stretches = fills)
        widths += across
        val asked = height(child, across, room, inner)
        val content = asked ?: tall(child, across, inner)
        // What is in a box holds it open, not the height it asks for.
        val held = if (asked == null || room == null) content else minOf(content, tall(child, across, inner))
        // A part of a height nobody knows is as good as none.
        val basis = if (room == null) null else child.down(child.box.basis, room, inner)
        val floor = child.down(child.box.minHeight, room, inner) ?: if (child.box.clips) 0f else held
        val most = child.down(child.box.maxHeight, room, inner) ?: Float.MAX_VALUE
        DrawnShare(child, child.margins(inner), basis ?: content, minOf(floor, most), most)
    }
    val around = items.fold(0f) { sum, item -> sum + item.margin.down } +
        place.box.gapDown * maxOf(0, items.size - 1)
    val sum = items.fold(0f) { total, item -> total + item.asked } + around
    val whole = room ?: maxOf(least, sum)
    DrawnShare.spread(items, whole - around)
    val free = whole - items.fold(0f) { total, item -> total + item.size + item.margin.down }
    val starts = starts(place, items, free, across = false)
    var bottom = 0f
    items.forEachIndexed { index, item ->
        val child = item.place
        val across = widths[index]
        val same = height(child, across, room, inner) == null && abs(tall(child, across, inner) - item.size) < 0.01f
        settle(child, across, if (same) null else item.size, inner)
        val spare = inner - across - item.margin.across
        val left = item.margin.left + when {
            child.springs(3) || child.springs(1) -> springing(child, spare, 3, 1)
            child.standIn(place) == DrawnAlign.Center -> spare / 2
            child.standIn(place) == DrawnAlign.End -> spare
            else -> 0f
        }
        bottom += starts[index] + item.margin.top
        child.origin = Offset(left, bottom)
        bottom += item.size + item.margin.bottom
    }
    return maxOf(bottom, if (room == null) sum else 0f)
}

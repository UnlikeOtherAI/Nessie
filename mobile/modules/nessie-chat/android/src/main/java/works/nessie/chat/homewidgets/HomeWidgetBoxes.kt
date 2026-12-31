package works.nessie.chat

/** The room a part is offered. Null is as much as it wants; it may also be endless. */
internal data class HomeWidgetRoom(val width: Float?, val height: Float?) {
    fun less(x: Float, y: Float) =
        HomeWidgetRoom(width?.let { maxOf(0f, it - x) }, height?.let { maxOf(0f, it - y) })

    fun along(axis: HomeWidgetAxis) = if (axis == HomeWidgetAxis.Across) width else height
    fun with(axis: HomeWidgetAxis, length: Float?) =
        if (axis == HomeWidgetAxis.Across) copy(width = length) else copy(height = length)
}

internal enum class HomeWidgetAxis { Across, Down }

/** What is collected while a layout is drawn. */
internal class HomeWidgetSheet {
    private var list = mutableListOf<HomeWidgetMark>()
    val marks: List<HomeWidgetMark> get() = list
    val areas = mutableListOf<HomeWidgetArea>()
    val words = mutableListOf<String>()

    fun mark(mark: HomeWidgetMark) {
        list.add(mark)
    }

    /** The marks [draw] makes, as one. */
    fun group(opacity: Float, cut: HomeWidgetRect?, radius: Float, draw: () -> Unit) {
        val before = list
        val inside = mutableListOf<HomeWidgetMark>()
        list = inside
        draw()
        list = before
        if (inside.isNotEmpty()) mark(HomeWidgetMark.Group(inside, opacity, cut, radius))
    }
}

/** A part that chose its size in the room it was offered, and can be drawn from a corner on. */
internal class HomeWidgetBox(
    val width: Float, val height: Float, val draw: HomeWidgetSheet.(left: Float, top: Float) -> Unit = { _, _ -> },
) {
    fun along(axis: HomeWidgetAxis) = if (axis == HomeWidgetAxis.Across) width else height
}

/** One part of a layout. It is asked for the same room several times, and answers from memory. */
internal class HomeWidgetElement(
    /** A higher one takes its room first. */
    val priority: Int,
    private val measure: (HomeWidgetRoom) -> HomeWidgetBox,
) {
    private val known = HashMap<HomeWidgetRoom, HomeWidgetBox>()

    fun box(room: HomeWidgetRoom): HomeWidgetBox = known.getOrPut(room) { measure(room) }
}

/**
 * A row or a column, which shares its room as SwiftUI's stacks do, so that a design made on one phone stands the same
 * on the other. The parts of a higher priority go first, and of those the ones that can change least; each is offered
 * an even share of what is left.
 */
internal class HomeWidgetStack(
    private val parts: List<HomeWidgetElement>, private val axis: HomeWidgetAxis, private val spacing: Float,
    /** Where a part narrower than the stack stands across it, from 0 to 1. */
    private val align: Float,
) {
    fun box(room: HomeWidgetRoom): HomeWidgetBox {
        if (parts.isEmpty()) return HomeWidgetBox(0f, 0f)
        val gaps = spacing * (parts.size - 1)
        val boxes = share(room, gaps)
        val across = if (axis == HomeWidgetAxis.Across) HomeWidgetAxis.Down else HomeWidgetAxis.Across
        val length = boxes.sumOf { it.along(axis).toDouble() }.toFloat() + gaps
        val breadth = boxes.maxOf { it.along(across) }
        fun draw(sheet: HomeWidgetSheet, left: Float, top: Float) {
            var at = 0f
            for (box in boxes) {
                val aside = (breadth - box.along(across)) * align
                if (axis == HomeWidgetAxis.Across) {
                    box.draw(sheet, left + at, top + aside)
                } else {
                    box.draw(sheet, left + aside, top + at)
                }
                at += box.along(axis) + spacing
            }
        }
        val isAcross = axis == HomeWidgetAxis.Across
        return HomeWidgetBox(if (isAcross) length else breadth, if (isAcross) breadth else length) { left, top ->
            draw(this, left, top)
        }
    }

    private fun share(room: HomeWidgetRoom, gaps: Float): List<HomeWidgetBox> {
        val whole = room.along(axis) ?: return parts.map { it.box(room) }
        fun size(part: HomeWidgetElement, length: Float) = part.box(room.with(axis, length)).along(axis)
        val boxes = arrayOfNulls<HomeWidgetBox>(parts.size)
        var left = maxOf(0f, whole - gaps)
        val groups = parts.indices.groupBy { parts[it].priority }.toSortedMap(compareByDescending<Int> { it })
        for ((priority, group) in groups) {
            val kept = parts.filter { it.priority < priority }.sumOf { size(it, 0f).toDouble() }.toFloat()
            // One that takes any length is asked last, whatever its least length is.
            val order = group.sortedBy { size(parts[it], Float.POSITIVE_INFINITY) - size(parts[it], 0f) }
            order.forEachIndexed { turn, index ->
                val offer = maxOf(0f, left - kept) / (order.size - turn)
                val box = parts[index].box(room.with(axis, offer))
                boxes[index] = box
                left = if (left.isInfinite()) left else maxOf(0f, left - box.along(axis))
            }
        }
        return boxes.map { requireNotNull(it) }
    }
}

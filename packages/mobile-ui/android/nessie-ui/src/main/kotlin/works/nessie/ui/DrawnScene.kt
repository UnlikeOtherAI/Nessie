package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size

/**
 * A page laid out at one width: every box knows where on the page it stands. [top] is where the window of the
 * layers starts: the part of a long page a person is looking at.
 */
internal class DrawnScene(page: DrawnPage, width: Float, ruler: DrawnRuler, top: Float = 0f) {
    val root = DrawnPlace(page.root)
    val layers: List<DrawnPlace>
    val size: Size

    init {
        val layout = DrawnLayout(ruler)
        val wide = maxOf(1f, page.width ?: width)
        val own = layout.width(root, wide)
        layout.settle(root, own, layout.height(root, own, page.window, wide), wide)
        val margin = root.margins(wide)
        val sheet = Rect(0f, 0f, wide, root.size.height + margin.down)
        layout.finish(root, Offset(margin.left, margin.top), sheet)
        val start = maxOf(0f, top)
        val window = Rect(0f, start, wide, start + (page.window ?: sheet.height))
        layers = page.layers.map { layer ->
            val place = DrawnPlace(layer.box)
            val anchor = layer.beside?.let { root.find(it) }
            if (anchor != null) layout.standBeside(place, anchor.frame, layer.side, window)
            else layout.arrange(place, window, window.topLeft)
            place
        }
        val low = if (layers.isEmpty()) page.window ?: 0f else window.bottom
        size = Size(maxOf(wide, root.extent.right), maxOf(sheet.bottom, root.extent.bottom, low))
    }

    /** What a tap at this point does: the topmost box there that does something. A near miss counts. */
    fun action(point: Offset, slack: Float, run: (DrawnPlace, Offset) -> String?): String? {
        layers.asReversed().firstNotNullOfOrNull { it.hit(point, run) }?.let { return it.action }
        root.hit(point, run)?.action?.let { return it }
        if (slack <= 0 || layers.isNotEmpty()) return null
        var best: String? = null
        var nearest = slack
        root.walk { place ->
            val action = place.box.action ?: return@walk
            val across = maxOf(place.frame.left - point.x, 0f, point.x - place.frame.right)
            val down = maxOf(place.frame.top - point.y, 0f, point.y - place.frame.bottom)
            val distance = maxOf(across, down)
            if (distance < nearest || (best == null && distance <= slack)) {
                best = action
                nearest = distance
            }
        }
        return best
    }
}

/** The box that was pressed; [action] is what it does, or null for nothing. */
internal class DrawnHit(val action: String?)

internal fun Rect.inside(insets: DrawnInsets): Rect {
    val left = left + insets.left
    val top = top + insets.top
    return Rect(left, top, maxOf(left, right - insets.right), maxOf(top, bottom - insets.bottom))
}

private fun Rect.around(other: Rect) =
    Rect(minOf(left, other.left), minOf(top, other.top), maxOf(right, other.right), maxOf(bottom, other.bottom))

/** Gives a box and everything in it their places on the page. [holder] is what boxes out of the flow go by. */
internal fun DrawnLayout.finish(place: DrawnPlace, origin: Offset, holder: Rect) {
    val shift = place.box.shift
    val moved = Offset(
        shift?.getOrNull(0)?.value(place.size.width) ?: 0f, shift?.getOrNull(1)?.value(place.size.height) ?: 0f)
    val frame = Rect(origin + moved, place.size)
    place.frame = frame
    val inside = if (place.box.holds) frame.inside(place.edges) else holder
    place.flow.forEach { finish(it, frame.topLeft + it.origin, inside) }
    val still = frame.inside(place.chrome(place.size.width)).topLeft
    place.apart.forEach { arrange(it, inside, still) }
    // Later is higher, unless a box says otherwise.
    if (place.children.any { it.box.depth != 0 || it.box.place != null }) {
        place.children = place.children.sortedBy {
            it.box.depth * 2 + if (it.box.place == null && !it.box.holds) 0 else 1
        }
    }
    place.extent = if (place.box.clips) frame
    else place.children.fold(frame) { whole, child -> whole.around(child.extent) }
}

/** Stands a box that is out of the flow against its holder; [still] is where the flow would have put it. */
internal fun DrawnLayout.arrange(place: DrawnPlace, holder: Rect, still: Offset) {
    fun side(index: Int, whole: Float) = place.box.place?.getOrNull(index)?.value(whole)
    val top = side(0, holder.height)
    val right = side(1, holder.width)
    val bottom = side(2, holder.height)
    val left = side(3, holder.width)
    val margin = place.margins(holder.width)
    val wide = if (place.box.width == null && left != null && right != null && !place.box.fit) {
        place.clampedAcross(maxOf(0f, holder.width - left - right - margin.across), holder.width)
    } else {
        // A part of the width is a part of the whole holder, whatever the sides say.
        place.across(place.box.width, holder.width)?.let { place.clampedAcross(it, holder.width) }
            ?: width(place, maxOf(0f, holder.width - (left ?: 0f) - (right ?: 0f)), stretches = false)
    }
    val asked = height(place, wide, holder.height, holder.width)
        ?: if (top != null && bottom != null) {
            place.clampedDown(
                maxOf(0f, holder.height - top - bottom - margin.down), holder.height, holder.width)
        } else null
    settle(place, wide, asked, holder.width)
    val spareAcross = holder.width - (left ?: 0f) - (right ?: 0f) - wide - margin.across
    val spareDown = holder.height - (top ?: 0f) - (bottom ?: 0f) - place.size.height - margin.down
    val across = when {
        left != null && right != null && place.springs(3) ->
            holder.left + left + spareAcross / if (place.springs(1)) 2 else 1
        left != null -> holder.left + left
        right != null -> holder.right - right - wide - margin.across
        else -> still.x
    }
    val down = when {
        top != null && bottom != null && place.springs(0) ->
            holder.top + top + spareDown / if (place.springs(2)) 2 else 1
        top != null -> holder.top + top
        bottom != null -> holder.bottom - bottom - place.size.height - margin.down
        else -> still.y
    }
    finish(place, Offset(across + margin.left, down + margin.top), holder)
}

/** Opens a box beside another, on the other side when there is no room, and always inside the window. */
internal fun DrawnLayout.standBeside(place: DrawnPlace, anchor: Rect, side: DrawnSide, window: Rect) {
    val gap = NessieSpace.s8.value
    val wide = minOf(width(place, window.width - 2 * gap, stretches = false), window.width - 2 * gap)
    settle(place, wide, height(place, wide, window.height, window.width), window.width)
    val size = place.size
    var left = anchor.left
    var top = anchor.bottom + gap
    when (side) {
        DrawnSide.Top -> if (anchor.top - size.height - gap >= window.top + gap) top = anchor.top - size.height - gap
        DrawnSide.Left -> {
            left = anchor.left - size.width - gap
            top = anchor.top
            if (left < gap) left = anchor.right + gap
        }
        DrawnSide.Right -> {
            left = anchor.right + gap
            top = anchor.top
            if (left + size.width > window.right - gap) left = anchor.left - size.width - gap
        }
        DrawnSide.Center -> {
            left = anchor.center.x - size.width / 2
            top = anchor.center.y - size.height / 2
        }
        DrawnSide.Bottom -> if (top + size.height > window.bottom - gap) top = anchor.top - size.height - gap
    }
    left = maxOf(gap, minOf(left, maxOf(gap, window.right - size.width - gap)))
    top = maxOf(window.top + gap, minOf(top, maxOf(window.top + gap, window.bottom - size.height - gap)))
    finish(place, Offset(left, top), window)
}

package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size

/** How much room words take, and how far down their first line stands. */
internal class DrawnMeasure(val size: Size, val baseline: Float)

/** What only the platform knows: how much room words take, and how large a picture is. */
internal interface DrawnRuler {
    /** Words set in lines no wider than [width], or in one line. */
    fun words(box: DrawnBox, width: Float?): DrawnMeasure

    /** The widest word, which no line can break. */
    fun longestWord(box: DrawnBox): Float

    fun picture(key: String): Size?
}

/** How far a line reaches above and below the letters' own line. */
internal class DrawnReach(val above: Float, val below: Float)

/**
 * Lays a page out as a browser would: blocks under each other, rows, columns, grids and lines of mixed content.
 * Nothing here draws or knows the screen.
 */
internal class DrawnLayout(private val ruler: DrawnRuler) {
    // How wide content wants to be

    /** The width of the border box: as narrow as its content allows, or as wide as it likes. */
    fun wanted(place: DrawnPlace, narrow: Boolean): Float {
        (if (narrow) place.narrowest else place.widest)?.let { return it }
        val own = place.across(place.box.width, null) ?: (content(place, narrow) + place.chrome(null).across)
        val value = place.clampedAcross(own, null)
        if (narrow) place.narrowest = value else place.widest = value
        return value
    }

    /** How narrow a row may make this box: what is in it counts, not the width the box asks for. */
    fun narrowed(place: DrawnPlace): Float = content(place, true) + place.chrome(null).across

    /** How narrow a grid may make this box: a least width of its own counts, and what hides its overflow has none. */
    fun least(place: DrawnPlace): Float {
        if (place.across(place.box.width, null) != null) return wanted(place, true)
        place.across(place.box.minWidth, null)?.let { return it }
        return if (place.box.clips) 0f else wanted(place, true)
    }

    /** A picture that is a part of what is around it, or no wider than that, never makes it wider. */
    private fun yields(box: DrawnBox): Boolean =
        listOfNotNull(box.width, box.maxWidth).any { it.value(null) == null }

    private fun content(place: DrawnPlace, narrow: Boolean): Float {
        val box = place.box
        if (place.isLeaf) {
            if (box.runs == null) return if (narrow && yields(box)) 0f else natural(place)?.width ?: 0f
            return if (narrow && !box.single) ruler.longestWord(box) else ruler.words(box, null).size.width
        }
        if (box.layout == DrawnFlow.Grid) return gridWanted(place, narrow)
        val widths = place.flow.map { wanted(it, narrow) + it.margins(null).across }
        return when {
            box.layout == DrawnFlow.Row && (!narrow || !box.wrap) ->
                widths.sum() + box.gapAcross * maxOf(0, widths.size - 1)
            box.layout == DrawnFlow.Line && !narrow -> widths.sum()
            else -> widths.maxOrNull() ?: 0f
        }
    }

    /** The size of a picture or a drawing before anybody asks for another. */
    fun natural(place: DrawnPlace): Size? {
        place.vector?.let { return it.size }
        val picture = place.box.picture ?: return null
        val read = ruler.picture(picture.key)
        val shape = read?.let { it.height / maxOf(1f, it.width) } ?: 0.6f
        val width = picture.width
        val height = picture.height
        return when {
            width != null && height != null -> Size(width, height)
            width != null -> Size(width, width * shape)
            height != null -> Size(height / maxOf(0.01f, shape), height)
            else -> read
        }
    }

    // One box

    /** The width of a box in a column of this width: what it asks for, its content's, or all of it. */
    fun width(place: DrawnPlace, whole: Float, stretches: Boolean = true): Float {
        val box = place.box
        val room = whole - place.margins(whole).across
        place.across(box.width, whole)?.let { return place.clampedAcross(it, whole) }
        val shrinks = box.fit || !stretches || box.picture != null || place.vector != null
        val height = box.height?.value(null)
        if (box.ratio != null && shrinks && height != null) return place.clampedAcross(height * box.ratio, whole)
        if (!shrinks) return place.clampedAcross(maxOf(0f, room), whole)
        val least = minOf(wanted(place, true), wanted(place, false))
        return place.clampedAcross(minOf(wanted(place, false), maxOf(room, least)), whole)
    }

    /**
     * A height the box asks for, or null when its content decides. [room] is the height around it, when it is known.
     */
    fun height(place: DrawnPlace, width: Float, room: Float?, whole: Float): Float? {
        place.down(place.box.height, room, whole)?.let { return place.clampedDown(it, room, whole) }
        val ratio = place.box.ratio
        if (ratio != null && ratio > 0) return place.clampedDown(width / ratio, room, whole)
        if (place.box.picture == null && place.vector == null) return null
        val size = natural(place)?.takeIf { it.width > 0 } ?: return null
        val chrome = place.chrome(whole)
        val inner = maxOf(0f, width - chrome.across)
        val own = if (place.box.drawing?.stretch == true) size.height else inner * size.height / size.width
        return place.clampedDown(own + chrome.down, room, whole)
    }

    /** How tall the box is at this width when only its content decides. */
    fun tall(place: DrawnPlace, width: Float, whole: Float): Float {
        place.heights[width]?.let {
            place.baseline = it.baseline
            return it.height
        }
        settle(place, width, null, whole)
        place.heights[width] = DrawnPlace.Tall(place.size.height, place.baseline)
        return place.size.height
    }

    /** Gives a box its size and its children their places in it. */
    fun settle(place: DrawnPlace, width: Float, height: Float?, whole: Float) {
        val asked = DrawnPlace.Settled(width, height)
        if (place.settled == asked) return
        place.settled = asked
        val chrome = place.chrome(whole)
        val inner = maxOf(0f, width - chrome.across)
        val room = height?.let { maxOf(0f, it - chrome.down) }
        val least = maxOf(0f, (place.down(place.box.minHeight, null, whole) ?: 0f) - chrome.down)
        place.baseline = null
        var used = 0f
        if (!place.isLeaf) {
            used = when (place.box.layout) {
                DrawnFlow.Row -> row(place, inner, room, least)
                DrawnFlow.Column -> column(place, inner, room, least)
                DrawnFlow.Grid -> grid(place, inner, room, least)
                DrawnFlow.Line -> line(place, inner)
                else -> block(place, inner, room)
            }
            place.flow.forEach { it.origin += Offset(chrome.left, chrome.top) }
            place.baseline =
                place.flow.firstNotNullOfOrNull { child -> child.baseline?.let { child.origin.y + it } }
        } else if (place.box.runs != null) {
            val words = ruler.words(place.box, inner)
            used = words.size.height
            place.baseline = chrome.top + words.baseline
        }
        place.size = Size(width, height ?: place.clampedDown(used + chrome.down, null, whole))
    }

    // Blocks and lines

    private fun block(place: DrawnPlace, inner: Float, room: Float?): Float {
        var bottom = 0f
        var pending = 0f
        place.flow.forEach { child ->
            val margin = child.margins(inner)
            val across = width(child, inner)
            settle(child, across, height(child, across, room, inner), inner)
            val spare = maxOf(0f, inner - across - margin.across)
            var left = margin.left
            if (child.springs(3)) left += if (child.springs(1)) spare / 2 else spare
            bottom += collapsed(pending, margin.top)
            child.origin = Offset(left, bottom)
            bottom += child.size.height
            pending = margin.bottom
        }
        return maxOf(0f, bottom + pending)
    }

    /** Words and boxes that share lines, as in a paragraph with a badge in it. */
    private fun line(place: DrawnPlace, inner: Float): Float {
        var bottom = 0f
        var used = 0f
        val row = mutableListOf<DrawnPlace>()
        fun finish() {
            if (row.isEmpty()) return
            bottom += lineOf(place, row, inner, used, bottom)
            row.clear()
            used = 0f
        }
        place.flow.forEach { child ->
            val margin = child.margins(inner)
            val across = width(child, inner, stretches = false)
            settle(child, across, height(child, across, null, inner), inner)
            if (used + margin.left + across > inner + 0.5f) finish()
            row += child
            used += across + margin.across
            if (child.box.breaks) finish()
        }
        finish()
        return bottom
    }

    /** Stands one line and returns how tall it is. */
    private fun lineOf(place: DrawnPlace, row: List<DrawnPlace>, inner: Float, used: Float, top: Float): Float {
        val spare = maxOf(0f, inner - used + row.last().margins(inner).right)
        var left = when (place.box.justify) {
            DrawnJustify.Center -> spare / 2
            DrawnJustify.End -> spare
            else -> 0f
        }
        val reach = measures(row, inner)
        val height = maxOf(place.box.line ?: 0f, reach.above + reach.below)
        val extra = (height - reach.above - reach.below) / 2
        row.forEach { child ->
            val margin = child.margins(inner)
            val own = child.size.height + margin.down
            val down = when (child.box.stand) {
                DrawnAlign.Start -> 0f
                DrawnAlign.Center -> (height - own) / 2
                DrawnAlign.End -> height - own
                else -> extra + reach.above - (margin.top + (child.baseline ?: (child.size.height + margin.bottom)))
            }
            child.origin = Offset(left + margin.left, top + down + margin.top)
            left += child.size.width + margin.across
        }
        return height
    }

    companion object {
        /** Two margins that meet are one: the larger, or their sum when one of them pulls. */
        fun collapsed(above: Float, below: Float): Float = when {
            above >= 0 && below >= 0 -> maxOf(above, below)
            above < 0 && below < 0 -> minOf(above, below)
            else -> above + below
        }

        fun measures(row: List<DrawnPlace>, whole: Float): DrawnReach {
            var above = 0f
            var below = 0f
            var other = 0f
            row.forEach { child ->
                val margin = child.margins(whole)
                val own = child.size.height + margin.down
                if (child.box.stand == null || child.box.stand == DrawnAlign.Baseline) {
                    val rise = margin.top + (child.baseline ?: (child.size.height + margin.bottom))
                    above = maxOf(above, rise)
                    below = maxOf(below, own - rise)
                } else {
                    other = maxOf(other, own)
                }
            }
            // A box that stands on its own only makes the line taller, evenly.
            val extra = maxOf(0f, other - above - below) / 2
            return DrawnReach(above + extra, below + extra)
        }
    }
}

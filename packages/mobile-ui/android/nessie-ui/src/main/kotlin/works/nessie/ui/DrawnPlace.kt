package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size

/**
 * One box of a page and where it ends up standing. It is laid out against its parent first and gets its place on
 * the page at the end, when everything around it is known. One thread lays a page out and hands it on whole.
 */
internal class DrawnPlace(val box: DrawnBox) {
    class Tall(val height: Float, val baseline: Float?)

    data class Settled(val width: Float, val height: Float?)

    var children: List<DrawnPlace> = box.children.map { DrawnPlace(it) }

    /** Against the border box of its parent, until [frame] is known. */
    var origin = Offset.Zero
    var size = Size.Zero

    /** How far down the first line of words stands. */
    var baseline: Float? = null
    var frame = Rect.Zero

    /** The frame and everything in it that sticks out. */
    var extent = Rect.Zero
    val vector: NessieVectorDocument? = box.drawing?.let { NessieVectorDocument.read(it.svg.toByteArray()) }

    /** Its words set in lines, kept for drawing. */
    var lines: DrawnLines? = null

    /** What the last layout was for, so the same question is answered once. */
    var settled: Settled? = null
    var narrowest: Float? = null
    var widest: Float? = null
    val heights = HashMap<Float, Tall>()

    /** The boxes that take part in the flow, and those that stand on their own. */
    val flow: List<DrawnPlace> = children.filter { it.box.place == null }
    val apart: List<DrawnPlace> = children.filter { it.box.place != null }

    val isLeaf get() = box.layout == null

    val edges: DrawnInsets
        get() {
            val edges = box.edges ?: return DrawnInsets()
            fun width(side: Int) = edges.getOrNull(side)?.width ?: 0f
            return DrawnInsets(width(0), width(1), width(2), width(3))
        }

    /** Padding and edges together. */
    fun chrome(whole: Float?): DrawnInsets = DrawnInsets.of(box.padding, whole) + edges

    fun margins(whole: Float?): DrawnInsets = DrawnInsets.of(box.margin, whole)

    /** Whether a side shares out what is left over: top, right, bottom, left. */
    fun springs(side: Int): Boolean = box.margin != null && box.margin.size == 4 && box.margin[side] == null

    /** A measure the box asks for, as the size of its border box. */
    fun across(length: DrawnLength?, whole: Float?): Float? {
        val value = length?.value(whole) ?: return null
        return maxOf(0f, if (box.inner) value + chrome(whole).across else value)
    }

    fun down(length: DrawnLength?, whole: Float?, padding: Float?): Float? {
        val value = length?.value(whole) ?: return null
        return maxOf(0f, if (box.inner) value + chrome(padding).down else value)
    }

    fun clampedAcross(value: Float, whole: Float?): Float {
        val most = across(box.maxWidth, whole)?.let { minOf(value, it) } ?: value
        return maxOf(most, across(box.minWidth, whole) ?: 0f)
    }

    fun clampedDown(value: Float, whole: Float?, padding: Float?): Float {
        val most = down(box.maxHeight, whole, padding)?.let { minOf(value, it) } ?: value
        return maxOf(most, down(box.minHeight, whole, padding) ?: 0f)
    }

    fun find(name: String): DrawnPlace? =
        if (box.id == name) this else children.firstNotNullOfOrNull { it.find(name) }

    fun walk(visit: (DrawnPlace) -> Unit) {
        visit(this)
        children.forEach { it.walk(visit) }
    }

    /**
     * The topmost box at a point is the one pressed. When it does nothing the box around it is asked, never one that
     * it covers. [run] answers for links among the words.
     */
    fun hit(point: Offset, run: (DrawnPlace, Offset) -> String?): DrawnHit? {
        if (!extent.contains(point) || (box.clips && !frame.contains(point))) return null
        val above = children.asReversed().firstNotNullOfOrNull { it.hit(point, run) }
        if (above != null) return DrawnHit(above.action ?: box.action)
        if (!frame.contains(point)) return null
        val link = if (box.runs.orEmpty().any { it.action != null }) run(this, point) else null
        return DrawnHit(link ?: box.action)
    }
}

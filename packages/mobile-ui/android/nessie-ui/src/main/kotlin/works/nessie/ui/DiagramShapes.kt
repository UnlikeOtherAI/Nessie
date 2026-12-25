package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import kotlin.math.hypot

/** How large the shape is so that a block of words fits inside its outline. Everything is in dp. */
internal fun NessieDiagramShape.sizeAround(words: Size): Size {
    val wide = words.width + 2 * NessieSpace.s12.value
    val high = words.height + 2 * NessieSpace.s8.value
    val round = this == NessieDiagramShape.Circle || this == NessieDiagramShape.DoubleCircle
    val size = when (this) {
        NessieDiagramShape.Rectangle, NessieDiagramShape.Rounded -> Size(wide, high)
        NessieDiagramShape.Stadium -> Size(wide + high / 2, high)
        NessieDiagramShape.Subroutine -> Size(wide + 2 * NessieSpace.s8.value, high)
        NessieDiagramShape.Cylinder -> Size(wide, high + 2 * NessieSpace.s12.value)
        NessieDiagramShape.Circle, NessieDiagramShape.DoubleCircle -> {
            val rim = if (this == NessieDiagramShape.Circle) NessieSpace.s16 else NessieSpace.s24
            val side = hypot(words.width, words.height) + rim.value
            Size(side, side)
        }
        NessieDiagramShape.Flag -> Size(wide + NessieSpace.s16.value, high)
        NessieDiagramShape.Diamond ->
            Size(words.width / 0.6f + NessieSpace.s16.value, words.height / 0.4f + NessieSpace.s8.value)
        NessieDiagramShape.Hexagon, NessieDiagramShape.LeanRight, NessieDiagramShape.LeanLeft,
        NessieDiagramShape.Trapezoid, NessieDiagramShape.TrapezoidFlipped -> Size(wide + high, high)
    }
    val width = maxOf(size.width, NessieSize.touchTarget.value + NessieSpace.s20.value)
    val height = maxOf(size.height, NessieSize.touchTarget.value)
    return if (round) Size(maxOf(width, height), maxOf(width, height)) else Size(width, height)
}

/** The outline inside a rectangle; the second path holds the lines drawn over the fill. */
internal fun NessieDiagramShape.outline(rect: Rect): Pair<Path, Path> {
    val slant = minOf(rect.height / 2, rect.width / 4)
    val wide = rect.width
    val high = rect.height
    val edge = Path()
    val marks = Path()
    fun polygon(vararg points: Pair<Float, Float>) {
        points.forEachIndexed { index, (x, y) ->
            if (index == 0) edge.moveTo(rect.left + x, rect.top + y) else edge.lineTo(rect.left + x, rect.top + y)
        }
        edge.close()
    }
    when (this) {
        NessieDiagramShape.Rectangle -> edge.addRect(rect)
        NessieDiagramShape.Rounded -> edge.addRoundRect(RoundRect(rect, CornerRadius(NessieRadius.md.value)))
        NessieDiagramShape.Stadium -> edge.addRoundRect(RoundRect(rect, CornerRadius(high / 2)))
        NessieDiagramShape.Subroutine -> {
            edge.addRect(rect)
            for (x in listOf(rect.left + NessieSpace.s8.value, rect.right - NessieSpace.s8.value)) {
                marks.moveTo(x, rect.top)
                marks.lineTo(x, rect.bottom)
            }
        }
        NessieDiagramShape.Cylinder -> {
            val lid = NessieSpace.s12.value
            edge.moveTo(rect.left, rect.top + lid / 2)
            edge.quadraticTo(rect.center.x, rect.top - lid / 2, rect.right, rect.top + lid / 2)
            edge.lineTo(rect.right, rect.bottom - lid / 2)
            edge.quadraticTo(rect.center.x, rect.bottom + lid / 2, rect.left, rect.bottom - lid / 2)
            edge.close()
            marks.moveTo(rect.left, rect.top + lid / 2)
            marks.quadraticTo(rect.center.x, rect.top + lid * 1.5f, rect.right, rect.top + lid / 2)
        }
        NessieDiagramShape.Circle -> edge.addOval(rect)
        NessieDiagramShape.DoubleCircle -> {
            edge.addOval(rect)
            marks.addOval(rect.deflate(NessieSpace.s4.value))
        }
        NessieDiagramShape.Flag ->
            polygon(0f to 0f, wide to 0f, wide to high, 0f to high, NessieSpace.s16.value to high / 2)
        NessieDiagramShape.Diamond -> polygon(wide / 2 to 0f, wide to high / 2, wide / 2 to high, 0f to high / 2)
        NessieDiagramShape.Hexagon -> polygon(slant to 0f, wide - slant to 0f, wide to high / 2, wide - slant to high,
            slant to high, 0f to high / 2)
        NessieDiagramShape.LeanRight -> polygon(slant to 0f, wide to 0f, wide - slant to high, 0f to high)
        NessieDiagramShape.LeanLeft -> polygon(0f to 0f, wide - slant to 0f, wide to high, slant to high)
        NessieDiagramShape.Trapezoid -> polygon(slant to 0f, wide - slant to 0f, wide to high, 0f to high)
        NessieDiagramShape.TrapezoidFlipped -> polygon(0f to 0f, wide to 0f, wide - slant to high, slant to high)
    }
    return edge to marks
}

/** The two far corners of an arrow's tip: [size] back along the line and half of it to each side. */
internal fun tipCorners(end: Offset, from: Offset, size: Float): Pair<Offset, Offset>? {
    val length = (end - from).getDistance()
    if (length <= 0f) return null
    val along = (end - from) / length
    val back = end - along * size
    val beside = Offset(-along.y, along.x) * (size / 2)
    return back + beside to back - beside
}

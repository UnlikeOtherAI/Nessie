package works.nessie.ui

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

private const val SHADOW_STEPS = 6

/**
 * Draws a page that has been laid out, in the page's own units. Only what reaches into [visible] is drawn.
 */
internal class DrawnPainter(private val pictures: Map<String, ImageBitmap>, private val visible: Rect) {
    fun draw(scope: DrawScope, place: DrawnPlace) {
        val seen = place.extent.inflate(SPILL).overlaps(visible) && place.box.opacity > 0
        if (seen) with(scope) { drawPlace(place) }
    }

    private fun DrawScope.drawPlace(place: DrawnPlace) {
        val box = place.box
        val canvas = drawContext.canvas
        val frame = place.frame
        val faded = box.opacity < 1
        canvas.save()
        if (faded) canvas.saveLayer(place.extent.inflate(SPILL), Paint().apply { alpha = box.opacity })
        if (box.turn != null) {
            canvas.translate(frame.center.x, frame.center.y)
            canvas.rotate(box.turn)
            canvas.translate(-frame.center.x, -frame.center.y)
        }
        val corners = corners(box, frame)
        val outer = path(frame, corners)
        shadows(box, frame, corners, outer)
        ground(box, frame, outer)
        edges(place, corners, outer)
        canvas.save()
        if (box.clips) canvas.clipPath(path(frame.inside(place.edges), innerCorners(corners, place.edges)))
        content(place)
        place.children.forEach { draw(this, it) }
        canvas.restore()
        outline(box, frame, corners)
        if (faded) canvas.restore()
        canvas.restore()
    }

    // Content

    private fun DrawScope.content(place: DrawnPlace) {
        if (!place.isLeaf) return
        val inside = place.frame.inside(place.chrome(place.frame.width))
        val vector = place.vector
        val picture = place.box.picture
        when {
            place.box.runs != null -> place.lines?.draw(this, inside.topLeft)
            vector != null -> drawVectorIn(vector, inside, place.box.drawing?.stretch == true)
            picture != null -> drawPictureIn(picture, inside)
        }
    }

    private fun DrawScope.drawPictureIn(picture: DrawnPicture, room: Rect) {
        val image = pictures[picture.key]
        if (image == null || image.width == 0 || image.height == 0) {
            // A picture that is not here leaves its place visible.
            drawRect(Color.Gray.copy(alpha = 0.12f), room.topLeft, room.size)
            return
        }
        var across = room.width / image.width
        var down = room.height / image.height
        if (picture.fit != DrawnFit.Fill) {
            across = if (picture.fit == DrawnFit.Cover) maxOf(across, down) else minOf(across, down)
            down = across
        }
        withTransform({
            clipRect(room.left, room.top, room.right, room.bottom)
            translate(room.center.x - image.width * across / 2, room.center.y - image.height * down / 2)
            scale(across, down, Offset.Zero)
        }) { drawImage(image, dstOffset = IntOffset.Zero, dstSize = IntSize(image.width, image.height)) }
    }

    // Looks

    private fun DrawScope.ground(box: DrawnBox, frame: Rect, outer: Path) {
        box.fill?.let { VectorColors.read(it) }?.takeIf { it.alpha > 0 }?.let { drawPath(outer, it) }
        // The first of several is on top.
        box.blends.asReversed().filter { it.stops.size > 1 }.forEach { blend ->
            val (from, into) = blendLine(blend.angle, frame)
            val stops = blend.stops.map { it.offset to (VectorColors.read(it.color) ?: Color.Transparent) }
            drawPath(outer, Brush.linearGradient(*stops.toTypedArray(), start = from, end = into))
        }
    }

    /** A few outlines on top of each other fade out as a blurred edge does. */
    private fun DrawScope.shadows(box: DrawnBox, frame: Rect, corners: List<Float>, outer: Path) {
        if (box.shadows.isEmpty()) return
        val hole = Path().apply {
            addRect(frame.inflate(400f))
            addPath(outer)
            fillType = PathFillType.EvenOdd
        }
        withTransform({ clipPath(hole) }) {
            box.shadows.asReversed().forEach { shadow ->
                val color = VectorColors.read(shadow.color)?.takeIf { it.alpha > 0 } ?: return@forEach
                val steps = if (shadow.blur > 0) SHADOW_STEPS else 1
                repeat(steps) { step ->
                    val fade = if (steps == 1) 0f else shadow.blur * (0.5f - step / (steps - 1f))
                    val out = shadow.spread + fade
                    val rect = frame.translate(shadow.x, shadow.y).inflate(out)
                    if (rect.width > 0 && rect.height > 0) {
                        drawPath(path(rect, corners.map { maxOf(0f, it + out) }), color.faded(1f / steps))
                    }
                }
            }
        }
    }

    private fun DrawScope.outline(box: DrawnBox, frame: Rect, corners: List<Float>) {
        val outline = box.outline?.takeIf { it.width > 0 } ?: return
        val color = VectorColors.read(outline.color) ?: return
        val out = outline.offset + outline.width / 2
        val rect = frame.inflate(out)
        if (rect.width <= 0 || rect.height <= 0) return
        drawPath(path(rect, corners.map { if (it > 0) maxOf(0f, it + out) else 0f }), color, style = outline.stroke())
    }

    private fun DrawScope.edges(place: DrawnPlace, corners: List<Float>, outer: Path) {
        val edges = place.box.edges?.takeIf { it.size == 4 } ?: return
        val frame = place.frame
        val first = edges[0]
        if (first != null && first.width > 0 && edges.all { it == first }) {
            val color = VectorColors.read(first.color)?.takeIf { it.alpha > 0 } ?: return
            val half = first.width / 2
            val rect = frame.inflate(-half)
            if (rect.width > 0 && rect.height > 0) {
                drawPath(path(rect, corners.map { maxOf(0f, it - half) }), color, style = first.stroke())
            }
            return
        }
        val inside = frame.inside(place.edges)
        val ring = Path().apply {
            addPath(outer)
            addPath(path(inside, innerCorners(corners, place.edges)))
            fillType = PathFillType.EvenOdd
        }
        val out = listOf(frame.topLeft, frame.topRight, frame.bottomRight, frame.bottomLeft)
        val into = listOf(inside.topLeft, inside.topRight, inside.bottomRight, inside.bottomLeft)
        withTransform({ clipPath(ring) }) {
            edges.forEachIndexed { side, edge ->
                val color = edge?.takeIf { it.width > 0 }?.let { VectorColors.read(it.color) }
                if (edge == null || color == null) return@forEachIndexed
                val next = (side + 1) % 4
                if (edge.dashed) {
                    drawLine(
                        color, (out[side] + into[side]) / 2f, (out[next] + into[next]) / 2f, edge.width,
                        pathEffect = edge.dashes(),
                    )
                } else {
                    drawPath(shape(listOf(out[side], out[next], into[next], into[side])), color)
                }
            }
        }
    }

    private fun shape(points: List<Offset>) = Path().apply {
        points.forEachIndexed { index, point ->
            if (index == 0) moveTo(point.x, point.y) else lineTo(point.x, point.y)
        }
        close()
    }

    companion object {
        /** How far a shadow or an outline may reach out of its box. */
        private const val SPILL = 40f

        private fun DrawnEdge.dashes() = PathEffect.dashPathEffect(floatArrayOf(width * 3, width * 3))

        private fun DrawnEdge.stroke() = Stroke(width, pathEffect = if (dashed) dashes() else null)

        /** Where a gradient of this angle starts and ends: 0 goes up, 90 to the right. */
        fun blendLine(angle: Float, frame: Rect): Pair<Offset, Offset> {
            val turn = (angle * PI / 180).toFloat()
            val half = (abs(frame.width * sin(turn)) + abs(frame.height * cos(turn))) / 2
            val reach = Offset(sin(turn) * half, -cos(turn) * half)
            return frame.center - reach to frame.center + reach
        }

        /** Corners that would meet or cross are made smaller together, as in CSS. */
        fun corners(box: DrawnBox, frame: Rect): List<Float> {
            val corners = box.corners?.takeIf { it.size == 4 } ?: return SQUARE
            val asked = corners.map { maxOf(0f, it?.value(minOf(frame.width, frame.height)) ?: 0f) }
            fun share(first: Int, second: Int, side: Float): Float {
                val both = asked[first] + asked[second]
                return if (both > 0) side / both else 1f
            }
            val tight = minOf(
                minOf(share(0, 1, frame.width), share(2, 3, frame.width)),
                minOf(share(1, 2, frame.height), share(3, 0, frame.height)), 1f,
            )
            return asked.map { it * maxOf(0f, tight) }
        }

        private val SQUARE = listOf(0f, 0f, 0f, 0f)

        private fun innerCorners(corners: List<Float>, edge: DrawnInsets): List<Float> = listOf(
            corners[0] - maxOf(edge.top, edge.left), corners[1] - maxOf(edge.top, edge.right),
            corners[2] - maxOf(edge.bottom, edge.right), corners[3] - maxOf(edge.bottom, edge.left),
        ).map { maxOf(0f, it) }

        private fun path(rect: Rect, corners: List<Float>) = Path().apply {
            if (corners.none { it > 0 }) addRect(rect)
            else addRoundRect(
                RoundRect(
                    rect, CornerRadius(corners[0]), CornerRadius(corners[1]), CornerRadius(corners[2]),
                    CornerRadius(corners[3]),
                ),
            )
        }
    }
}

/** The room of a drawing inside another one. [stretch] fills it and gives up the shape. */
private fun DrawScope.drawVectorIn(document: NessieVectorDocument, room: Rect, stretch: Boolean) {
    if (room.width <= 0 || room.height <= 0) return
    val place = VectorMatrix.fit(document.box, room, if (stretch) "none" else document.ratio).toMatrix()
    withTransform({
        clipRect(room.left, room.top, room.right, room.bottom)
        transform(place)
    }) { drawVector(document.items) }
}

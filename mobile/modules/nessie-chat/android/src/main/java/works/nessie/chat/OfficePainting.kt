package works.nessie.chat

import android.graphics.LinearGradient
import android.graphics.RadialGradient
import android.graphics.Shader
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.IntSize
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

internal fun officeColor(colour: String): Color = Color(officeArgb(colour))

/**
 * Where text is drawn. A document's text takes the theme's ink, and a colour of its own is kept readable on the
 * theme's surface; a slide keeps its own colours on its own paper. `surface` is `RRGGBB`, or null on a slide.
 */
internal class OfficePaper(val ink: Color, private val surface: String?) {
    private val readable = mutableMapOf<String, Color>()

    /** True where the theme decides how text looks. */
    val themed get() = surface != null

    /** A colour the file gives a run, as it is drawn here. */
    fun colour(file: String): Color = readable.getOrPut(file) {
        officeColor(if (surface == null) file else officeReadable(file, surface))
    }
}

/** Turns a shape's fill the way its geometry is turned: about the middle, mirrored first and then rotated. */
internal fun Modifier.officeTurn(turn: OfficeTurn): Modifier = if (turn == OfficeTurn()) this else graphicsLayer {
    rotationZ = turn.degrees.toFloat()
    scaleX = if (turn.flipHorizontal) -1f else 1f
    scaleY = if (turn.flipVertical) -1f else 1f
}

/** A silhouette drawn into a box of any size. */
internal fun officePath(outline: OfficeOutline, box: Size): Path {
    val across = box.width / 100f
    val down = box.height / 100f
    val path = Path()
    var x = 0.0
    var y = 0.0
    for (part in outline.segments) {
        when (part) {
            is OfficeSegment.Move -> {
                x = part.x
                y = part.y
                path.moveTo((x * across).toFloat(), (y * down).toFloat())
            }
            is OfficeSegment.Line -> {
                x = part.x
                y = part.y
                path.lineTo((x * across).toFloat(), (y * down).toFloat())
            }
            is OfficeSegment.Bend -> {
                path.quadraticTo(
                    (part.controlX * across).toFloat(), (part.controlY * down).toFloat(),
                    (part.x * across).toFloat(), (part.y * down).toFloat(),
                )
                x = part.x
                y = part.y
            }
            is OfficeSegment.Curve -> {
                path.cubicTo(
                    (part.x1 * across).toFloat(), (part.y1 * down).toFloat(),
                    (part.x2 * across).toFloat(), (part.y2 * down).toFloat(),
                    (part.x * across).toFloat(), (part.y * down).toFloat(),
                )
                x = part.x
                y = part.y
            }
            is OfficeSegment.Arc -> {
                val place = officeArc(x, y, part)
                if (place == null) {
                    path.lineTo((part.x * across).toFloat(), (part.y * down).toFloat())
                } else {
                    val left = (place.centerX - place.radiusX) * across
                    val top = (place.centerY - place.radiusY) * down
                    path.arcTo(
                        Rect(
                            left.toFloat(), top.toFloat(),
                            (left + place.radiusX * 2 * across).toFloat(), (top + place.radiusY * 2 * down).toFloat(),
                        ),
                        place.start.toFloat(), place.sweep.toFloat(), false,
                    )
                }
                x = part.x
                y = part.y
            }
            OfficeSegment.Close -> path.close()
        }
    }
    return path
}

private fun officePositions(stops: List<OfficeStop>): FloatArray? {
    val placed = stops.mapNotNull { it.position }
    if (placed.size != stops.size) return null
    return FloatArray(placed.size) { (placed[it] / 100.0).toFloat().coerceIn(0f, 1f) }
}

private fun officeColours(stops: List<OfficeStop>): IntArray = stops.map { officeColor(it.rgb).toArgb() }.toIntArray()

private fun officeLinear(fill: OfficeFill.Linear, box: Size): Shader {
    val radians = Math.toRadians(fill.angle)
    val across = sin(radians)
    val down = -cos(radians)
    val half = (abs(across) * box.width + abs(down) * box.height) / 2
    val middleX = box.width / 2.0
    val middleY = box.height / 2.0
    return LinearGradient(
        (middleX - across * half).toFloat(), (middleY - down * half).toFloat(),
        (middleX + across * half).toFloat(), (middleY + down * half).toFloat(),
        officeColours(fill.stops), officePositions(fill.stops), Shader.TileMode.CLAMP,
    )
}

/** A circle from its centre to the corner of the box farthest from it, as a stylesheet's radial gradient is. */
private fun officeRadial(fill: OfficeFill.Radial, box: Size): Shader {
    val x = fill.centerX / 100 * box.width
    val y = fill.centerY / 100 * box.height
    val reach = maxOf(
        hypot(x, y), hypot(box.width - x, y), hypot(x, box.height - y), hypot(box.width - x, box.height - y),
    )
    return RadialGradient(
        x.toFloat(), y.toFloat(), reach.toFloat().coerceAtLeast(0.5f),
        officeColours(fill.stops), officePositions(fill.stops), Shader.TileMode.CLAMP,
    )
}

/** A gradient made for the box it fills, each time the box changes size. */
private class OfficeGradient(private val make: (Size) -> Shader) : ShaderBrush() {
    override fun createShader(size: Size): Shader = make(size)
}

/** A fill with everything its size needs worked out once. */
private class OfficePaint(private val coat: OfficeCoat, box: Size) {
    private val contours = coat.fill as? OfficeFill.Contours
    private val boundary = officePath(if (contours?.followsOutline == true) coat.outline else officeBoxOutline, box)
    private val layers = contours?.let { officeLayers(it) }.orEmpty()
    private val across = box.width / 100f
    private val down = box.height / 100f

    /** What clips the fill to its silhouette. */
    val silhouette = officePath(coat.outline, box)

    /** Draws the fill over the whole of the shape it is called in. */
    fun DrawScope.draw() {
        when (val fill = coat.fill) {
            is OfficeFill.Solid -> drawRect(officeColor(fill.rgb))
            is OfficeFill.Linear -> drawRect(OfficeGradient { officeLinear(fill, it) })
            is OfficeFill.Radial -> drawRect(OfficeGradient { officeRadial(fill, it) })
            is OfficeFill.Contours -> for (layer in layers) {
                translate(layer.x.toFloat() * across, layer.y.toFloat() * down) {
                    scale(layer.scaleX.toFloat(), layer.scaleY.toFloat(), pivot = Offset.Zero) {
                        drawPath(boundary, officeColor(layer.rgb))
                    }
                }
            }
        }
    }
}

/** A shape's fill, inside its silhouette and behind what the shape says. */
internal fun Modifier.officeCoat(coat: OfficeCoat): Modifier = drawWithCache {
    val paint = OfficePaint(coat, size)
    onDrawBehind {
        clipPath(paint.silhouette) {
            with(paint) { draw() }
        }
    }
}

/** A slide's paper: white, its own colour, its own gradient, or its own picture stretched to the slide. */
internal fun Modifier.officeBackdrop(backdrop: OfficeBackdrop, image: ImageBitmap?): Modifier = drawWithCache {
    val coat = (backdrop as? OfficeBackdrop.Coat)?.coat
    val paint = coat?.let { OfficePaint(it, size) }
    val paper = officeColor((coat?.fill as? OfficeFill.Solid)?.rgb ?: "FFFFFF")
    onDrawBehind {
        drawRect(paper)
        if (paint != null) with(paint) { draw() }
        if (image != null) drawImage(image, dstSize = IntSize(size.width.toInt(), size.height.toInt()))
    }
}

package works.nessie.ui

import android.graphics.Paint as TextPaint
import android.graphics.RadialGradient
import android.graphics.Typeface
import android.os.Build
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.LinearGradientShader
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.RadialGradientShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize

/** Draws the items of a drawing in its own units, wherever the scope stands. */
internal fun DrawScope.drawVector(items: List<VectorItem>) {
    items.forEach { item ->
        when (item) {
            is VectorItem.Shape -> drawShape(item)
            is VectorItem.Words -> drawWords(item.runs)
            is VectorItem.Picture -> drawPicture(item)
            is VectorItem.Group -> drawGroup(item)
        }
    }
}

private fun DrawScope.drawGroup(group: VectorItem.Group) {
    val clip = group.clip?.let { hole(it, group.items) }
    withTransform({
        transform(group.transform.toMatrix())
        if (clip != null) clipPath(clip)
    }) {
        if (group.opacity >= 1) {
            drawVector(group.items)
        } else {
            val canvas = drawContext.canvas
            // Everything on one sheet first, so that overlaps do not show through each other.
            val room = VectorItem.bounds(group.items)?.takeIf { group.items.none { it is VectorItem.Words } }
            canvas.saveLayer((room ?: SHEET).inflate(SPILL), Paint().apply { alpha = group.opacity })
            drawVector(group.items)
            canvas.restore()
        }
    }
}

/** Far beyond any drawing: the layer is cut to what is on the screen. */
private val SHEET = Rect(-100_000f, -100_000f, 100_000f, 100_000f)
private const val SPILL = 1_000f

private fun hole(clip: VectorClip, items: List<VectorItem>): Path {
    val place = if (clip.boxed) VectorMatrix.boxed(VectorItem.bounds(items)) else VectorMatrix()
    val whole = Path()
    clip.holes.forEach { hole ->
        val part = Path()
        part.addPath(hole.path.drawn)
        part.transform((place * hole.transform).toMatrix())
        whole.addPath(part)
    }
    if (clip.holes.isNotEmpty() && clip.holes.all { it.evenOdd }) whole.fillType = PathFillType.EvenOdd
    return whole
}

internal fun VectorMatrix.toMatrix() = Matrix().also {
    it[0, 0] = a
    it[0, 1] = b
    it[1, 0] = c
    it[1, 1] = d
    it[3, 0] = e
    it[3, 1] = f
}

private fun DrawScope.drawShape(shape: VectorItem.Shape) {
    val path = shape.path.drawn
    path.fillType = if (shape.evenOdd) PathFillType.EvenOdd else PathFillType.NonZero
    shape.fill.brush(shape.path.bounds)?.let { drawPath(path, it) }
    val line = shape.line
    shape.stroke.brush(shape.path.bounds)?.let { brush ->
        drawPath(
            path, brush,
            style = Stroke(
                line.width, line.miter,
                when (line.cap) {
                    "round" -> StrokeCap.Round
                    "square" -> StrokeCap.Square
                    else -> StrokeCap.Butt
                },
                when (line.join) {
                    "round" -> StrokeJoin.Round
                    "bevel" -> StrokeJoin.Bevel
                    else -> StrokeJoin.Miter
                },
                if (line.dash.isEmpty()) null else PathEffect.dashPathEffect(line.dash.toFloatArray(), line.phase),
            ),
        )
    }
}

private fun VectorPaint.brush(box: Rect?): Brush? = when (this) {
    VectorPaint.None -> null
    is VectorPaint.Plain -> SolidColor(color)
    is VectorPaint.Gradient -> when {
        !gradient.boxed -> VectorBrush(gradient, gradient.transform)
        // A flat line has no box to measure in, so it stays unpainted, as in a browser.
        box == null || box.isEmpty -> null
        else -> VectorBrush(gradient, VectorMatrix.boxed(box) * gradient.transform)
    }
}

private class VectorBrush(private val gradient: VectorGradient, private val place: VectorMatrix) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        // A gradient of one colour is that colour from end to end.
        val stops = if (gradient.stops.size == 1) gradient.stops + gradient.stops else gradient.stops
        val colors = stops.map { it.color }
        val offsets = stops.map { it.offset }
        val shader = when {
            !gradient.radial -> LinearGradientShader(gradient.from, gradient.into, colors, offsets)
            // Older systems light a radial gradient from its middle only.
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && gradient.radius > 0 -> RadialGradient(
                gradient.from.x, gradient.from.y, 0f, gradient.into.x, gradient.into.y, gradient.radius,
                LongArray(stops.size) { android.graphics.Color.pack(colors[it].toArgb()) }, offsets.toFloatArray(),
                android.graphics.Shader.TileMode.CLAMP,
            )
            else -> RadialGradientShader(gradient.into, maxOf(gradient.radius, 0.0001f), colors, offsets)
        }
        shader.setLocalMatrix(android.graphics.Matrix().apply {
            setValues(floatArrayOf(place.a, place.c, place.e, place.b, place.d, place.f, 0f, 0f, 1f))
        })
        return shader
    }
}

private fun DrawScope.drawPicture(picture: VectorItem.Picture) {
    val image = picture.image ?: return
    val rect = picture.rect
    val factor = minOf(rect.width / image.width, rect.height / image.height)
    // Whole numbers only, so the picture is drawn in its own pixels and scaled as a whole.
    withTransform({
        translate(rect.center.x - image.width * factor / 2, rect.center.y - image.height * factor / 2)
        scale(factor, factor, Offset.Zero)
    }) {
        drawImage(image, dstOffset = IntOffset.Zero, dstSize = IntSize(image.width, image.height))
    }
}

private fun DrawScope.drawWords(runs: List<VectorRun>) {
    val paints = runs.map { it.paint() }
    val widths = runs.mapIndexed { index, run -> paints[index].measureText(run.text) }
    var across = 0f
    var down = 0f
    runs.forEachIndexed { index, run ->
        if (run.across != null) {
            // The whole line up to the next one that has a place of its own is set around this one.
            val next = (index + 1 until runs.size).firstOrNull { runs[it].across != null } ?: runs.size
            val width = widths.subList(index, next).sum()
            across = run.across - when (run.anchor) {
                VectorAnchor.Start -> 0f
                VectorAnchor.Middle -> width / 2
                VectorAnchor.End -> width
            }
        }
        if (run.down != null) down = run.down
        across += run.shift.x
        down += run.shift.y
        drawContext.canvas.nativeCanvas.drawText(run.text, across, down + run.drop * run.size, paints[index])
        across += widths[index]
    }
}

private fun VectorRun.paint(): TextPaint = TextPaint(TextPaint.ANTI_ALIAS_FLAG).also {
    it.textSize = maxOf(0.1f, size)
    it.color = color.toArgb()
    it.isSubpixelText = true
    it.isLinearText = true
    it.letterSpacing = spacing / maxOf(0.1f, size)
    val family = when (face) {
        VectorFace.Plain -> Typeface.SANS_SERIF
        VectorFace.Serif -> Typeface.SERIF
        VectorFace.Mono -> Typeface.MONOSPACE
    }
    it.typeface = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        Typeface.create(family, weight, italic)
    } else {
        val bold = if (weight >= 600) Typeface.BOLD else Typeface.NORMAL
        Typeface.create(family, bold or if (italic) Typeface.ITALIC else Typeface.NORMAL)
    }
}

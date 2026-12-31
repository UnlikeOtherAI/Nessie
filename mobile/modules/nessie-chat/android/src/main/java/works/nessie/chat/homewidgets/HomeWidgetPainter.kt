package works.nessie.chat

import android.graphics.Paint as TextPaint
import android.graphics.Typeface
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/** Draws a widget in the units of its design. The app's preview and the Home Screen's picture are both made here. */
internal class HomeWidgetPainter(private val isDark: Boolean, private val icons: Typeface) {
    /** Everything behind the layout, over the whole of [room]. */
    fun DrawScope.background(background: HomeWidgetBackground, picture: ImageBitmap?, room: Size) {
        val gradient = background.gradient
        if (gradient != null) shade(gradient, room) else drawRect(color(HomeWidgetInk(background.color)), size = room)
        for (layer in background.layers) when (layer) {
            is HomeWidgetBackground.Drawing -> together(layer.opacity, room) {
                layer.drawing.drawIn(this, Rect(Offset.Zero, room))
            }
            is HomeWidgetBackground.Picture -> if (picture != null) cover(layer, picture, room)
            is HomeWidgetBackground.Shade -> shade(layer, room)
        }
    }

    fun DrawScope.marks(marks: List<HomeWidgetMark>, room: Size) {
        for (mark in marks) when (mark) {
            is HomeWidgetMark.Words -> words(mark)
            is HomeWidgetMark.Icon -> icon(mark)
            is HomeWidgetMark.Drawing -> mark.drawing.drawIn(this, mark.rect.rect)
            is HomeWidgetMark.Ground -> ground(mark)
            is HomeWidgetMark.Ring -> ring(mark)
            is HomeWidgetMark.Line -> line(mark)
            is HomeWidgetMark.Group -> group(mark, room)
        }
    }

    private fun color(ink: HomeWidgetInk): Color {
        val whole = Color(ink.color.argb(isDark))
        return whole.copy(alpha = whole.alpha * ink.alpha)
    }

    /** On one sheet first, so that parts over each other do not show through. */
    private fun DrawScope.together(opacity: Float, room: Size, draw: DrawScope.() -> Unit) {
        if (opacity >= 1) return draw()
        val canvas = drawContext.canvas
        canvas.saveLayer(Rect(Offset.Zero, room), Paint().also { it.alpha = opacity.coerceIn(0f, 1f) })
        draw()
        canvas.restore()
    }

    /** The colours reach the corners at every angle. */
    private fun DrawScope.shade(shade: HomeWidgetBackground.Shade, room: Size) {
        val turn = shade.angle * PI.toFloat() / 180
        val way = Offset(cos(turn), sin(turn))
        val half = (abs(room.width * way.x) + abs(room.height * way.y)) / 2
        val middle = Offset(room.width / 2, room.height / 2)
        val colors = listOf(color(HomeWidgetInk(shade.from)), color(HomeWidgetInk(shade.to)))
        drawRect(Brush.linearGradient(colors, middle - way * half, middle + way * half), size = room)
    }

    /** The picture fills the widget, and what it is about stays in sight. */
    private fun DrawScope.cover(layer: HomeWidgetBackground.Picture, picture: ImageBitmap, room: Size) {
        val zoom = maxOf(room.width / picture.width, room.height / picture.height)
        fun offset(room: Float, length: Float, point: Float) =
            (room / 2 - length * point).coerceIn(minOf(0f, room - length), 0f)
        withTransform({
            clipRect(0f, 0f, room.width, room.height)
            translate(
                offset(room.width, picture.width * zoom, layer.focusX),
                offset(room.height, picture.height * zoom, layer.focusY))
            // Whole numbers only, so the picture is drawn in its own pixels and scaled as a whole.
            scale(zoom, zoom, Offset.Zero)
        }) {
            drawImage(
                picture, dstOffset = IntOffset.Zero, dstSize = IntSize(picture.width, picture.height),
                alpha = layer.opacity, filterQuality = FilterQuality.Medium)
        }
    }

    private fun DrawScope.words(mark: HomeWidgetMark.Words) {
        val block = mark.lines.drawn as? HomeWidgetType.Block ?: return
        block.layout.paint.color = color(mark.ink).toArgb()
        val canvas = drawContext.canvas.nativeCanvas
        canvas.save()
        canvas.translate(mark.rect.left, mark.rect.top)
        canvas.scale(1 / HomeWidgetType.FINE, 1 / HomeWidgetType.FINE)
        canvas.translate(-block.aside, 0f)
        block.layout.draw(canvas)
        canvas.restore()
    }

    private fun DrawScope.icon(mark: HomeWidgetMark.Icon) {
        val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG or TextPaint.SUBPIXEL_TEXT_FLAG or TextPaint.LINEAR_TEXT_FLAG)
        paint.typeface = icons
        paint.textSize = mark.rect.width
        paint.textAlign = TextPaint.Align.CENTER
        paint.color = color(mark.ink).toArgb()
        val middle = mark.rect.top + mark.rect.height / 2 - (paint.ascent() + paint.descent()) / 2
        drawContext.canvas.nativeCanvas.drawText(
            String(Character.toChars(mark.glyph)), mark.rect.left + mark.rect.width / 2, middle, paint)
    }

    private fun DrawScope.ground(mark: HomeWidgetMark.Ground) =
        drawPath(rounded(mark.rect, mark.radius, mark.below), color(mark.ink))

    private fun DrawScope.ring(mark: HomeWidgetMark.Ring) {
        val line = Stroke(mark.thickness, cap = StrokeCap.Round)
        val inset = mark.thickness / 2
        val place = Offset(mark.rect.left + inset, mark.rect.top + inset)
        val size = Size(maxOf(0f, mark.rect.width - 2 * inset), maxOf(0f, mark.rect.height - 2 * inset))
        drawArc(color(mark.track), 0f, 360f, false, place, size, style = line)
        if (mark.done > 0) drawArc(color(mark.ink), -90f, 360 * mark.done, false, place, size, style = line)
    }

    /** The line, and its colour fading out below it. */
    private fun DrawScope.line(mark: HomeWidgetMark.Line) {
        val line = Path()
        mark.points.forEachIndexed { index, (x, y) -> if (index == 0) line.moveTo(x, y) else line.lineTo(x, y) }
        val under = Path().also {
            it.addPath(line)
            it.lineTo(mark.rect.right, mark.rect.bottom)
            it.lineTo(mark.rect.left, mark.rect.bottom)
            it.close()
        }
        val color = color(mark.ink)
        drawPath(under, Brush.verticalGradient(
            listOf(color.copy(alpha = color.alpha * 0.32f), color.copy(alpha = 0f)), mark.rect.top, mark.rect.bottom))
        drawPath(line, color, style = Stroke(2.5f, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }

    private fun DrawScope.group(group: HomeWidgetMark.Group, room: Size) = together(group.opacity, room) {
        val cut = group.cut
        if (cut == null) marks(group.marks, room)
        else clipPath(rounded(cut, group.radius, group.radius)) { marks(group.marks, room) }
    }

    private val HomeWidgetRect.rect get() = Rect(left, top, right, bottom)

    private fun rounded(place: HomeWidgetRect, above: Float, below: Float) = Path().also {
        val most = minOf(place.width, place.height) / 2
        val (top, bottom) = CornerRadius(minOf(above, most)) to CornerRadius(minOf(below, most))
        it.addRoundRect(RoundRect(place.rect, top, top, bottom, bottom))
    }
}

/** A widget over the whole of the scope, whose [room] is the widget's size in the units of its design. */
internal fun DrawScope.drawHomeWidget(
    painter: HomeWidgetPainter, background: HomeWidgetBackground, marks: List<HomeWidgetMark>, room: Size,
    picture: ImageBitmap?,
) = withTransform({ scale(size.width / room.width, size.height / room.height, Offset.Zero) }) {
    with(painter) {
        background(background, picture, room)
        marks(marks, room)
    }
}

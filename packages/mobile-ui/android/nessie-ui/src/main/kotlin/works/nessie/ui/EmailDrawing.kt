package works.nessie.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/** What every part of the email is drawn with: the page, how wide, and the pictures the host has fetched. */
@Immutable
internal data class EmailDrawing(
    val page: NessieEmailPage? = null,
    val phone: Boolean = true,
    val pictures: Map<String, ImageBitmap> = emptyMap(),
    /** Inside something as wide as what it holds, so nothing spreads to fill the room. */
    val hugging: Boolean = false,
    /** The reader's own density, for what the canvas adds round the email. */
    val controls: Density = Density(1f),
) {
    fun padding(frame: NessieEmailFrame): NessieEmailEdges {
        val padding = if (phone) frame.phonePadding ?: frame.padding else frame.padding
        val line = frame.border?.width ?: 0f
        return NessieEmailEdges(padding.top + line, padding.right + line, padding.bottom + line, padding.left + line)
    }

    /** What is drawn behind what a surface holds, once it is there. */
    fun picture(frame: NessieEmailFrame): ImageBitmap? = pictures[frame.background?.source.orEmpty()]

    /** The face a mail app without the web font shows. */
    fun family(face: NessieEmailFace): FontFamily = when (face) {
        NessieEmailFace.Serif -> FontFamily.Serif
        NessieEmailFace.Mono -> FontFamily.Monospace
        else -> when ((if (face == NessieEmailFace.Heading) page?.headingFont else page?.bodyFont)?.category) {
            "serif" -> FontFamily.Serif
            "monospace" -> FontFamily.Monospace
            "handwriting" -> FontFamily.Cursive
            else -> FontFamily.SansSerif
        }
    }
}

internal val LocalEmailDrawing = compositionLocalOf { EmailDrawing() }

/** The email's own pixels are dp and sp inside this: its density is the device's made `scale` times as large. */
@Composable
internal fun EmailScaled(drawing: EmailDrawing, scale: Float, content: @Composable () -> Unit) {
    CompositionLocalProvider(
        LocalEmailDrawing provides drawing,
        LocalDensity provides Density(drawing.controls.density * scale, 1f),
        content = content,
    )
}

/** What the canvas adds round the email keeps its own size and follows the reader's text size. */
@Composable
internal fun EmailControls(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalDensity provides LocalEmailDrawing.current.controls, content = content)
}

internal fun emailColor(css: String?): Color = css?.let { NessieColor.css(it) } ?: Color.Transparent

internal val NessieEmailAlign.horizontal: Alignment.Horizontal
    get() = when (this) {
        NessieEmailAlign.Left -> Alignment.Start
        NessieEmailAlign.Center -> Alignment.CenterHorizontally
        NessieEmailAlign.Right -> Alignment.End
    }

internal val NessieEmailAlign.text: TextAlign
    get() = when (this) {
        NessieEmailAlign.Left -> TextAlign.Left
        NessieEmailAlign.Center -> TextAlign.Center
        NessieEmailAlign.Right -> TextAlign.Right
    }

/** How much of the spare height goes above. */
private val NessieEmailValign.share: Float
    get() = when (this) {
        NessieEmailValign.Top -> 0f
        NessieEmailValign.Middle -> 0.5f
        NessieEmailValign.Bottom -> 1f
    }

/** A picture, or a rule, as a share of the room it is in. */
internal fun Modifier.emailShare(share: Float, length: Float? = null, most: Float? = null): Modifier =
    layout { measurable, constraints ->
        val room = if (constraints.hasBoundedWidth) constraints.maxWidth.toFloat() else 0f
        val wanted = length?.dp?.toPx() ?: minOf(room * share, most?.dp?.toPx() ?: Float.MAX_VALUE)
        val width = minOf(wanted, room).roundToInt()
        val placeable = measurable.measure(constraints.copy(minWidth = width, maxWidth = width))
        layout(placeable.width, placeable.height) { placeable.place(0, 0) }
    }

/** A surface: its colour, its picture under a veil and its outline. */
internal fun Modifier.emailFace(frame: NessieEmailFrame, picture: ImageBitmap?): Modifier = drawBehind {
    val radius = CornerRadius(minOf(frame.radius.dp.toPx(), size.minDimension / 2))
    val shape = Path().apply { addRoundRect(RoundRect(0f, 0f, size.width, size.height, radius)) }
    frame.fill?.let { drawPath(shape, emailColor(it)) }
    frame.background?.let { background ->
        clipPath(shape) {
            picture?.let { drawCovering(it) }
            drawRect(emailColor(background.veil), alpha = background.veilOpacity)
        }
    }
    frame.border?.let { border ->
        val width = border.width.dp.toPx()
        val dashes = if (border.dashed) PathEffect.dashPathEffect(floatArrayOf(width * 3, width * 2)) else null
        drawRoundRect(
            emailColor(border.color), Offset(width / 2, width / 2), Size(size.width - width, size.height - width),
            radius, Stroke(width, pathEffect = dashes),
        )
    }
}

private fun DrawScope.drawCovering(picture: ImageBitmap) {
    if (picture.width == 0 || picture.height == 0) return
    val scale = maxOf(size.width / picture.width, size.height / picture.height)
    val drawn = IntSize((picture.width * scale).roundToInt(), (picture.height * scale).roundToInt())
    val spare = Offset(size.width - drawn.width, size.height - drawn.height) / 2f
    drawImage(picture, dstOffset = IntOffset(spare.x.roundToInt(), spare.y.roundToInt()), dstSize = drawn)
}

private class EmailCellBox(val x: Int, val width: Int, val content: Placeable)

/**
 * The cells of a row side by side, one under another, or two across. The first half of what it holds are the
 * cells' faces, which are as tall as the tallest beside them, and the second half what is in the cells.
 */
@Composable
internal fun EmailRowLayout(
    row: NessieEmailNode.Row,
    phone: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Layout(content, modifier) { measurables, constraints ->
        val count = row.cells.size
        val faces = measurables.take(count)
        val held = measurables.drop(count)
        val ideal = row.cells.mapIndexed { index, cell ->
            if (cell.width == NessieEmailCellWidth.Hug) {
                held[index].maxIntrinsicWidth(Constraints.Infinity).toFloat()
            } else {
                0f
            }
        }
        val sizes = row.cells.map {
            EmailCellSize(it.width, if (it.width == NessieEmailCellWidth.Fixed) it.size.dp.toPx() else it.size)
        }
        val natural = sizes.indices.sumOf {
            (if (sizes[it].width == NessieEmailCellWidth.Fixed) sizes[it].size else ideal[it]).toDouble()
        }.toFloat()
        val most = if (constraints.hasBoundedWidth) constraints.maxWidth.toFloat() else natural
        val room = if (row.hug) minOf(most, natural) else most
        val mode = if (phone) row.phone else NessieEmailRowPhone.Keep
        fun cell(index: Int, x: Float, width: Float): EmailCellBox {
            // Both edges are rounded, so cells that meet leave no line between them.
            val start = x.roundToInt()
            val across = maxOf(0, (x + width).roundToInt() - start)
            return EmailCellBox(start, across, held[index].measure(Constraints(minWidth = across, maxWidth = across)))
        }
        val lines: List<List<EmailCellBox>> = when (mode) {
            NessieEmailRowPhone.Stack -> held.indices.map { listOf(cell(it, 0f, room)) }
            NessieEmailRowPhone.Pair -> held.indices.map { cell(it, it % 2 * room / 2, room / 2) }.chunked(2)
            NessieEmailRowPhone.Keep -> {
                val gap = row.gapShare * room
                val widths = emailCellWidths(sizes, ideal, room, gap)
                var x = 0f
                listOf(widths.mapIndexed { index, width ->
                    val start = if (row.flip && !phone) room - x - width else x
                    x += width + gap
                    cell(index, start, width)
                })
            }
        }
        val gap = if (mode == NessieEmailRowPhone.Stack) row.stackGap.dp.roundToPx() else 0
        val heights = lines.map { line -> line.maxOfOrNull { it.content.height } ?: 0 }
        val drawn = lines.flatten().mapIndexed { index, box ->
            val height = heights[lines.lineOf(index)]
            faces[index].measure(Constraints.fixed(box.width, height))
        }
        val height = heights.sum() + gap * maxOf(0, lines.size - 1)
        layout(constraints.constrainWidth(room.roundToInt()), constraints.constrainHeight(height)) {
            var y = 0
            var index = 0
            lines.forEachIndexed { at, line ->
                for (box in line) {
                    val spare = (heights[at] - box.content.height) * row.cells[index].frame.valign.share
                    drawn[index].place(box.x, y)
                    box.content.place(box.x, y + spare.roundToInt())
                    index += 1
                }
                y += heights[at] + gap
            }
        }
    }
}

/** The line holding the cell counted from the first of the row. */
private fun List<List<EmailCellBox>>.lineOf(index: Int): Int {
    var left = index
    return indexOfFirst { line -> (left < line.size).also { left -= line.size } }
}

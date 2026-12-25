package works.nessie.ui

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density

private const val LINES = 6
private val widest = NessieSize.workflowWidth.value - 2 * NessieSpace.s16.value

/** A diagram's words, laid out once at the reader's own text size. */
internal class DiagramWords(
    diagram: NessieDiagram, private val measurer: TextMeasurer, private val density: Density,
) {
    val titles = diagram.nodes.associate { it.id to measure(it.title, NessieTextRole.LabelStrong) }
    val captions = diagram.nodes.filter { it.caption.isNotEmpty() }
        .associate { it.id to measure(it.caption, NessieTextRole.Caption) }
    val labels = diagram.links.withIndex()
        .filter { it.value.label.isNotEmpty() && it.value.line != NessieDiagramLine.Hidden }
        .associate { it.index to measure(it.value.label, NessieTextRole.Caption) }
    val groups = diagram.groups.filter { it.title.isNotEmpty() }
        .associate { it.id to measure(it.title, NessieTextRole.CaptionStrong) }
    val sizes = DiagramSizes(
        nodes = diagram.nodes.associate { it.id to it.shape.sizeAround(block(it.id)) },
        labels = labels.mapValues { (_, words) ->
            val size = sizeOf(words)
            Size(size.width + NessieSpace.s8.value, size.height + NessieSpace.s4.value)
        },
        groups = groups.mapValues { (_, words) -> sizeOf(words) },
    )

    /** The block of a node's two texts, one under the other, in dp. */
    fun block(id: String): Size {
        val title = titles[id]?.let(::sizeOf) ?: Size.Zero
        val caption = captions[id]?.let(::sizeOf) ?: return title
        return Size(maxOf(title.width, caption.width), title.height + NessieSpace.s2.value + caption.height)
    }

    fun sizeOf(words: TextLayoutResult) =
        Size(words.size.width / density.density, words.size.height / density.density)

    private fun measure(text: String, role: NessieTextRole) = measurer.measure(
        text, role.style.copy(textAlign = TextAlign.Center), TextOverflow.Ellipsis, maxLines = LINES,
        constraints = Constraints(maxWidth = (widest * density.density).toInt()),
    )
}

/** Draws a placed diagram at any zoom, letters included, so nothing blurs. */
internal fun DrawScope.drawDiagram(
    diagram: NessieDiagram, words: DiagramWords, layout: DiagramLayout, view: WorkflowViewport, palette: NessiePalette,
) {
    val origin = view.offset * density
    val scale = view.zoom * density
    // Inside, one unit is one dp of the picture itself.
    withTransform({
        translate(origin.x, origin.y)
        scale(scale, scale, Offset.Zero)
    }) { drawPlaced(diagram, words, layout, palette) }
}

private fun DrawScope.drawPlaced(
    diagram: NessieDiagram, words: DiagramWords, layout: DiagramLayout, palette: NessiePalette,
) {
    for ((id, rect) in layout.groups) {
        val corner = CornerRadius(NessieRadius.lg.value)
        drawRoundRect(palette.surfaceRaised, rect.topLeft, rect.size, corner)
        drawRoundRect(palette.border, rect.topLeft, rect.size, corner, Stroke(NessieSize.borderWidth.value))
        words.groups[id]?.let {
            write(it, Offset(rect.center.x - words.sizeOf(it).width / 2, rect.top + NessieSpace.s8.value),
                palette.inkMuted)
        }
    }
    for (route in layout.routes) drawArrow(diagram.links[route.link], route, palette.inkMuted)
    for (node in diagram.nodes) layout.nodes[node.id]?.let { drawNode(node, it, words, palette) }
    for (route in layout.routes) {
        val label = route.label ?: continue
        val text = words.labels[route.link] ?: continue
        drawRoundRect(palette.surfaceSunken, label.topLeft, label.size, CornerRadius(NessieRadius.xs.value))
        write(text, label.topLeft + Offset(NessieSpace.s4.value, NessieSpace.s2.value), palette.inkMuted)
    }
}

/** The words were laid out in pixels, so they are drawn one pixel per pixel inside the dp picture. */
private fun DrawScope.write(words: TextLayoutResult, at: Offset, color: Color) {
    val scale = 1 / density
    withTransform({
        translate(at.x, at.y)
        scale(scale, scale, Offset.Zero)
    }) { drawText(words, color) }
}

private fun DrawScope.drawNode(node: NessieDiagramNode, rect: Rect, words: DiagramWords, palette: NessiePalette) {
    val (edge, marks) = node.shape.outline(rect)
    val line = node.tone?.let(palette::toneFill) ?: palette.borderStrong
    val dash = if (node.dashed) dashes(NessieSpace.s6.value, NessieSpace.s4.value) else null
    val stroke = Stroke(NessieSize.borderWidth.value * 1.5f, pathEffect = dash)
    drawPath(edge, node.tone?.let(palette::toneSoft) ?: palette.surface)
    drawPath(edge, line, style = stroke)
    drawPath(marks, line, style = stroke)
    val lower = if (node.shape == NessieDiagramShape.Cylinder) NessieSpace.s6.value else 0f
    val aside = if (node.shape == NessieDiagramShape.Flag) NessieSpace.s8.value else 0f
    val center = rect.center.x + aside
    val top = rect.center.y - words.block(node.id).height / 2 + lower
    val title = words.titles[node.id] ?: return
    val size = words.sizeOf(title)
    write(title, Offset(center - size.width / 2, top), if (node.opens) palette.link else palette.ink)
    words.captions[node.id]?.let {
        val under = top + size.height + NessieSpace.s2.value
        write(it, Offset(center - words.sizeOf(it).width / 2, under), palette.inkMuted)
    }
}

private fun dashes(on: Float, off: Float) = PathEffect.dashPathEffect(floatArrayOf(on, off))

private fun DrawScope.drawArrow(link: NessieDiagramLink, route: DiagramRoute, color: Color) {
    val points = route.points
    if (link.line == NessieDiagramLine.Hidden || points.size < 4) return
    val path = Path().apply {
        moveTo(points[0].x, points[0].y)
        for (index in 1 until points.size - 2 step 3) {
            val end = points[index + 2]
            cubicTo(points[index].x, points[index].y, points[index + 1].x, points[index + 1].y, end.x, end.y)
        }
    }
    val thick = link.line == NessieDiagramLine.Thick
    val dotted = link.line == NessieDiagramLine.Dotted
    drawPath(path, color, style = Stroke(
        if (thick) NessieSize.focusRing.value else NessieSize.borderWidth.value * 1.5f,
        pathEffect = if (dotted) dashes(NessieSpace.s4.value, NessieSpace.s4.value) else null))
    drawTip(link.head, points.last(), points[points.size - 2], color)
    drawTip(link.tail, points[0], points[1], color)
}

private fun DrawScope.drawTip(tip: NessieDiagramTip, end: Offset, from: Offset, color: Color) {
    val size = NessieSpace.s8.value
    val (left, right) = tipCorners(end, from, size) ?: return
    val width = NessieSize.borderWidth.value * 1.5f
    when (tip) {
        NessieDiagramTip.None -> Unit
        NessieDiagramTip.Arrow -> drawPath(Path().apply {
            moveTo(end.x, end.y)
            lineTo(left.x, left.y)
            lineTo(right.x, right.y)
            close()
        }, color)
        NessieDiagramTip.Circle -> drawCircle(color, size / 2, (end + (left + right) / 2f) / 2f)
        NessieDiagramTip.Cross -> {
            val back = end - (left + right) / 2f
            drawLine(color, left, right + back, width)
            drawLine(color, right, left + back, width)
        }
    }
}

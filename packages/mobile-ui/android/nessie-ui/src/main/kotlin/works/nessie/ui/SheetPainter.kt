package works.nessie.ui

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.sp

/** Everything a drawing of the sheet needs besides the place it is scrolled to. */
internal class SheetContents(
    val value: (NessieSheetCell) -> NessieSheetValue?,
    val selection: NessieSheetRange?,
    val people: List<NessieSheetPerson>,
    val resizes: Boolean,
    val records: NessieSheetRecords? = null,
)

private const val HEADING_SCALE = 0.92f
private const val TAG_SCALE = 0.85f
private const val PERSON_TINT = 0.13f
private const val DARK = 0.18f

/** Text on a colour the host chose. That colour does not follow the theme, so the text on it cannot either. */
internal fun inkOn(fill: Color): Color =
    (if (fill.luminance() < DARK) NessieThemes.dark else NessieThemes.light).content.ink

/** Draws the part of a sheet that is on the screen. The work depends on the screen, never on the sheet. */
internal class SheetPainter(private val palette: NessiePalette, private val measurer: TextMeasurer) {
    private val styles = HashMap<NessieSheetLook, TextStyle>()
    private val table = SheetRecordPainter(palette, measurer)

    private class ShownCell(val row: Int, val frame: SheetBox, val value: NessieSheetValue?)

    fun draw(scope: DrawScope, view: SheetViewport, contents: SheetContents) = with(scope) {
        drawRect(palette.surface)
        for (pane in view.panes) {
            clipRect(pane.clip.left.toFloat(), pane.clip.top.toFloat(), pane.clip.right.toFloat(),
                pane.clip.bottom.toFloat()) {
                cells(view, pane, contents)
                people(view, pane, contents)
                contents.selection?.let { selected(view.frame(it, pane), it) }
            }
        }
        headings(view, contents)
        contents.records?.let { with(table) { totals(view, it) } }
        frozenLines(view)
        handles(view, contents)
    }

    // One part of the sheet

    private fun DrawScope.fill(box: SheetBox, color: Color) = drawRect(
        color, Offset(box.left.toFloat(), box.top.toFloat()), Size(box.width.toFloat(), box.height.toFloat()),
    )

    private fun DrawScope.outline(box: SheetBox, color: Color, effect: PathEffect? = null) {
        val inset = NessieSize.borderWidth.toPx()
        drawRect(
            color,
            Offset(box.left.toFloat() + inset, box.top.toFloat() + inset),
            Size(maxOf(0f, box.width.toFloat() - 2 * inset), maxOf(0f, box.height.toFloat() - 2 * inset)),
            style = Stroke(NessieSpace.s2.toPx(), pathEffect = effect),
        )
    }

    private fun DrawScope.cells(view: SheetViewport, pane: SheetPane, contents: SheetContents) {
        val shown = shownCells(view, pane, contents)
        contents.records?.let { with(table) { ticked(view, pane, it) } }
        for (cell in shown) {
            cell.value?.look?.fill?.let { fill(cell.frame, it) }
            if (cell.value?.isMarked == true) fill(cell.frame, palette.warningSoft)
        }
        lines(view, pane)
        for (cell in shown) cell.value?.let { borders(it.look, cell.frame) }
        for ((index, cell) in shown.withIndex()) {
            val value = cell.value ?: continue
            val isTable = contents.records != null
            when (value.kind) {
                NessieSheetValue.Kind.Check -> with(table) { check(value, cell.frame) }
                NessieSheetValue.Kind.Choice -> with(table) { choice(value, cell.frame, style(value)) }
                else -> if (value.text.isNotEmpty()) {
                    write(value, cell.frame, if (isTable) 0.0 else roomAfter(index, shown), isTable)
                }
            }
        }
    }

    private fun shownCells(view: SheetViewport, pane: SheetPane, contents: SheetContents): List<ShownCell> {
        val shown = ArrayList<ShownCell>()
        for (row in pane.rows) {
            val height = view.rows.sizeOf(row)
            if (height <= 0) continue
            val top = pane.origin.y + view.rows.offsetOf(row)
            for (column in pane.columns) {
                val width = view.columns.sizeOf(column)
                if (width <= 0) continue
                val frame = SheetBox(pane.origin.x + view.columns.offsetOf(column), top, width, height)
                shown.add(ShownCell(row, frame, contents.value(NessieSheetCell(row, column))))
            }
        }
        return shown
    }

    /** Words run on over the empty cells beside them, as in any spreadsheet. */
    private fun roomAfter(index: Int, cells: List<ShownCell>): Double {
        var width = 0.0
        var next = index + 1
        while (next < cells.size && cells[next].row == cells[index].row &&
            cells[next].value?.text.isNullOrEmpty()) {
            width += cells[next].frame.width
            next++
        }
        return width
    }

    private fun DrawScope.lines(view: SheetViewport, pane: SheetPane) {
        val whole = view.frame(NessieSheetRange(1, 1, view.rows.count, view.columns.count), pane)
        val right = minOf(pane.clip.right, whole.right).toFloat()
        val bottom = minOf(pane.clip.bottom, whole.bottom).toFloat()
        for (row in pane.rows) {
            if (view.rows.sizeOf(row) <= 0) continue
            val y = (pane.origin.y + view.rows.offsetOf(row + 1)).toFloat() - HAIR
            drawLine(palette.divider, Offset(pane.clip.left.toFloat(), y), Offset(right, y), HAIR * 2)
        }
        for (column in pane.columns) {
            if (view.columns.sizeOf(column) <= 0) continue
            val x = (pane.origin.x + view.columns.offsetOf(column + 1)).toFloat() - HAIR
            drawLine(palette.divider, Offset(x, pane.clip.top.toFloat()), Offset(x, bottom), HAIR * 2)
        }
    }

    // One cell

    private fun DrawScope.borders(look: NessieSheetLook, frame: SheetBox) {
        val left = frame.left.toFloat()
        val top = frame.top.toFloat()
        val right = frame.right.toFloat()
        val bottom = frame.bottom.toFloat()
        look.top?.let { edge(it, Offset(left, top), Offset(right, top)) }
        look.right?.let { edge(it, Offset(right, top), Offset(right, bottom)) }
        look.bottom?.let { edge(it, Offset(left, bottom), Offset(right, bottom)) }
        look.left?.let { edge(it, Offset(left, top), Offset(left, bottom)) }
    }

    private fun DrawScope.edge(edge: NessieSheetEdge, from: Offset, to: Offset) {
        val color = edge.color ?: palette.ink
        val dot = NessieSpace.s2.toPx()
        val width = when (edge.style) {
            NessieSheetEdge.Style.Medium -> NessieSpace.s2
            NessieSheetEdge.Style.Thick -> NessieSize.focusRing
            else -> NessieSize.borderWidth
        }.toPx()
        val dots = if (edge.style == NessieSheetEdge.Style.Dotted) {
            PathEffect.dashPathEffect(floatArrayOf(dot, dot))
        } else null
        drawLine(color, from, to, width, pathEffect = dots)
        if (edge.style == NessieSheetEdge.Style.Double) {
            val shift = if (from.y == to.y) Offset(0f, dot) else Offset(dot, 0f)
            drawLine(color, from + shift, to + shift, width)
        }
    }

    private fun style(value: NessieSheetValue): TextStyle {
        val look = value.look
        val style = styles.getOrPut(look) {
            val lines = listOfNotNull(
                TextDecoration.Underline.takeIf { look.underline }, TextDecoration.LineThrough.takeIf { look.strike },
            )
            TextStyle(
                color = look.ink ?: look.fill?.let(::inkOn) ?: palette.ink,
                fontSize = (NessieSize.sheetText.value * look.textScale).sp,
                fontWeight = if (look.bold) FontWeight.SemiBold else FontWeight.Normal,
                fontStyle = if (look.italic) FontStyle.Italic else FontStyle.Normal,
                textDecoration = if (lines.isEmpty()) null else TextDecoration.combine(lines),
                fontFeatureSettings = "tnum",
            )
        }
        val color = when (value.kind) {
            NessieSheetValue.Kind.Error -> palette.dangerText
            NessieSheetValue.Kind.Link -> palette.link
            else -> style.color
        }
        return if (value.isPending) style.copy(color = color.copy(alpha = NessieOpacity.pressed))
        else if (color != style.color) style.copy(color = color) else style
    }

    private fun side(value: NessieSheetValue): NessieSheetLook.Side = value.look.side ?: when (value.kind) {
        NessieSheetValue.Kind.Text, NessieSheetValue.Kind.Choice, NessieSheetValue.Kind.Link ->
            NessieSheetLook.Side.Leading
        NessieSheetValue.Kind.Number -> NessieSheetLook.Side.Trailing
        else -> NessieSheetLook.Side.Center
    }

    private fun oneLine(text: String, style: TextStyle): TextLayoutResult =
        measurer.measure(text, style, overflow = TextOverflow.Clip, softWrap = false)

    private fun DrawScope.write(value: NessieSheetValue, frame: SheetBox, free: Double, isTable: Boolean) {
        val gap = NessieSpace.s4.toPx()
        val inside = frame.width.toFloat() - 2 * gap
        if (inside <= 0) return
        val style = style(value)
        val side = side(value)
        val text = if (value.look.wraps) {
            val align = when (side) {
                NessieSheetLook.Side.Leading -> TextAlign.Left
                NessieSheetLook.Side.Center -> TextAlign.Center
                NessieSheetLook.Side.Trailing -> TextAlign.Right
            }
            val width = maxOf(1, inside.toInt())
            measurer.measure(value.text, style.copy(textAlign = align), constraints = Constraints(width, width))
        } else {
            val line = oneLine(value.text, style)
            // A number that does not fit is never cut short: half of a number is a wrong number.
            if (value.kind == NessieSheetValue.Kind.Number && line.size.width > inside) {
                val one = maxOf(1, oneLine("#", style).size.width)
                oneLine("#".repeat(maxOf(1, (inside / one).toInt())), style)
            } else if (isTable && line.size.width > inside) {
                measurer.measure(
                    value.text, style, TextOverflow.Ellipsis, softWrap = false, maxLines = 1,
                    constraints = Constraints(maxWidth = maxOf(1, inside.toInt())),
                )
            } else line
        }
        val spills = value.kind == NessieSheetValue.Kind.Text && side == NessieSheetLook.Side.Leading
        val room = if (spills && !value.look.wraps) inside + free.toFloat() else inside
        val left = frame.left.toFloat() + gap + when {
            text.size.width >= room -> 0f
            side == NessieSheetLook.Side.Leading -> 0f
            side == NessieSheetLook.Side.Center -> (room - text.size.width) / 2
            else -> room - text.size.width
        }
        val spare = frame.height.toFloat() - text.size.height
        val top = frame.top.toFloat() + when {
            spare <= 0 -> 0f
            value.look.level == NessieSheetLook.Level.Top -> minOf(gap, spare)
            value.look.level == NessieSheetLook.Level.Middle -> spare / 2
            else -> maxOf(0f, spare - gap)
        }
        val clipLeft = frame.left.toFloat()
        clipRect(clipLeft, frame.top.toFloat(), clipLeft + gap + room, frame.bottom.toFloat()) {
            drawText(text, topLeft = Offset(left, top))
        }
    }

    // Selections and people

    private fun DrawScope.selected(frame: SheetBox, range: NessieSheetRange) {
        if (!range.isOneCell) fill(frame, palette.accentSoft)
        outline(frame, palette.accent)
    }

    private fun DrawScope.people(view: SheetViewport, pane: SheetPane, contents: SheetContents) {
        for (person in contents.people) {
            val frame = view.frame(person.range, pane)
            val clip = pane.clip
            if (frame.right <= clip.left || frame.left >= clip.right) continue
            if (frame.bottom <= clip.top || frame.top >= clip.bottom) continue
            fill(frame, person.color.copy(alpha = PERSON_TINT))
            val dash = NessieSpace.s4.toPx()
            val draft = person.draft
            outline(frame, person.color,
                if (draft == null) null else PathEffect.dashPathEffect(floatArrayOf(dash, dash)))
            tag(if (draft.isNullOrEmpty()) person.name else person.name + ": " + draft, person.color, frame, clip)
        }
    }

    private fun DrawScope.tag(words: String, color: Color, frame: SheetBox, clip: SheetBox) {
        val style = TextStyle(
            color = inkOn(color), fontSize = (NessieSize.sheetText.value * TAG_SCALE).sp,
            fontWeight = FontWeight.SemiBold,
        )
        val text = measurer.measure(words, style, TextOverflow.Ellipsis, softWrap = false, maxLines = 1,
            constraints = Constraints(maxWidth = maxOf(1, (clip.width / 2).toInt())))
        val gap = NessieSpace.s4.toPx()
        val width = text.size.width + 2 * gap
        val height = text.size.height.toDouble()
        val above = frame.top - height >= clip.top
        val left = minOf(maxOf(frame.left, clip.left), clip.right - width)
        val top = if (above) frame.top - height else frame.bottom
        fill(SheetBox(left, top, width.toDouble(), height), color)
        drawText(text, topLeft = Offset(left.toFloat() + gap, top.toFloat()))
    }

    // Headings, frozen lines and handles

    private fun DrawScope.headings(view: SheetViewport, contents: SheetContents) {
        fill(SheetBox(0.0, 0.0, view.width, view.columnHead), palette.surfaceSunken)
        fill(SheetBox(0.0, 0.0, view.rowHead, view.height), palette.surfaceSunken)
        val selection = contents.selection
        val columns = HashSet<Int>()
        val rows = HashSet<Int>()
        for (pane in view.panes) {
            val across = SheetBox(pane.clip.left, 0.0, pane.clip.width, view.columnHead)
            for (column in pane.columns) {
                val width = view.columns.sizeOf(column)
                if (width <= 0 || !columns.add(column)) continue
                val place = SheetBox(pane.origin.x + view.columns.offsetOf(column), 0.0, width, view.columnHead)
                val isSelected = selection != null && column in selection.left..selection.right
                val own = contents.records?.heading(column)
                if (own == null) heading(NessieSheetCell.columnName(column), place, across, isSelected)
                else with(table) { heading(own, place, across, isSelected, contents.resizes) }
            }
            val down = SheetBox(0.0, pane.clip.top, view.rowHead, pane.clip.height)
            for (row in pane.rows) {
                val height = view.rows.sizeOf(row)
                if (height <= 0 || !rows.add(row)) continue
                val place = SheetBox(0.0, pane.origin.y + view.rows.offsetOf(row), view.rowHead, height)
                val isSelected = selection != null && row in selection.top..selection.bottom
                val records = contents.records
                if (records?.onTick == null) heading(row.toString(), place, down, isSelected)
                else with(table) { tick(row, records.isTicked(row), place, down, isSelected) }
            }
        }
        fill(SheetBox(0.0, view.columnHead - 1, view.width, 1.0), palette.borderStrong)
        fill(SheetBox(view.rowHead - 1, 0.0, 1.0, view.height), palette.borderStrong)
    }

    private fun DrawScope.heading(name: String, place: SheetBox, clip: SheetBox, isSelected: Boolean) {
        clipRect(clip.left.toFloat(), clip.top.toFloat(), clip.right.toFloat(), clip.bottom.toFloat()) {
            if (isSelected) fill(place, palette.accentSoft)
            fill(SheetBox(place.right - 1, place.top, 1.0, place.height), palette.divider)
            fill(SheetBox(place.left, place.bottom - 1, place.width, 1.0), palette.divider)
            val text = oneLine(name, TextStyle(
                color = if (isSelected) palette.ink else palette.inkMuted,
                fontSize = (NessieSize.sheetText.value * HEADING_SCALE).sp,
                fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                fontFeatureSettings = "tnum",
            ))
            drawText(text, topLeft = Offset(
                (place.left + (place.width - text.size.width) / 2).toFloat(),
                (place.top + (place.height - text.size.height) / 2).toFloat(),
            ))
        }
    }

    private fun DrawScope.frozenLines(view: SheetViewport) {
        val width = NessieSpace.s2.toPx().toDouble()
        if (view.frozenHeight > 0) {
            fill(SheetBox(0.0, view.columnHead + view.frozenHeight - width / 2, view.width, width),
                palette.borderStrong)
        }
        if (view.frozenWidth > 0) {
            fill(SheetBox(view.rowHead + view.frozenWidth - width / 2, 0.0, width, view.height),
                palette.borderStrong)
        }
    }

    private fun DrawScope.handles(view: SheetViewport, contents: SheetContents) {
        val range = contents.selection ?: return
        val radius = NessieSize.sheetHandle.toPx() / 2
        for (place in view.handles(range).toList().filterNotNull()) {
            val middle = Offset(place.x.toFloat(), place.y.toFloat())
            drawCircle(palette.surface, radius, middle)
            drawCircle(palette.accent, radius - NessieSpace.s2.toPx(), middle)
        }
        if (contents.records != null || !contents.resizes || !range.coversRows(view.rows.count)) return
        val edge = view.edgeOf(range.right) ?: return
        val half = NessieSize.focusRing.toPx()
        val inset = NessieSpace.s8.toPx()
        drawRoundRect(
            palette.accent, Offset(edge.toFloat() - half, inset),
            Size(half * 2, view.columnHead.toFloat() - 2 * inset),
            CornerRadius(half),
        )
    }

    private companion object {
        const val HAIR = 0.5f
    }
}

package works.nessie.ui

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp

private const val DIGIT_WIDTH = 0.62

/** The width of the row numbers of a table of records: a box, then the number. */
internal fun Density.sheetTicksWidth(rows: Int, scale: Double): Double {
    val still = NessieSpace.s8 + NessieSize.iconMd + NessieSpace.s4 + NessieSpace.s8
    return still.toPx() + rows.toString().length * NessieSize.sheetText.value * DIGIT_WIDTH * scale
}

/** Draws what only a table of records has: names over the columns, boxes, small labels and the line of totals. */
internal class SheetRecordPainter(private val palette: NessiePalette, private val measurer: TextMeasurer) {
    private fun DrawScope.fill(box: SheetBox, color: Color) = drawRect(
        color, Offset(box.left.toFloat(), box.top.toFloat()), Size(box.width.toFloat(), box.height.toFloat()),
    )

    private inline fun DrawScope.within(box: SheetBox, draw: DrawScope.() -> Unit) =
        clipRect(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat()) { draw() }

    private fun DrawScope.symbol(name: NessieIconName, size: Dp, color: Color, left: Double, middle: Double) {
        val points = size.toSp()
        val glyph = measurer.measure(String(Character.toChars(name.glyph)), TextStyle(
            color = color, fontSize = points, lineHeight = points, fontFamily = iconFont,
            platformStyle = PlatformTextStyle(includeFontPadding = false),
        ), softWrap = false)
        val side = size.toPx()
        drawText(glyph, topLeft = Offset(
            left.toFloat() + (side - glyph.size.width) / 2, middle.toFloat() - glyph.size.height / 2f,
        ))
    }

    private fun words(text: String, color: Color, strong: Boolean, room: Double): TextLayoutResult = measurer.measure(
        text,
        TextStyle(
            color = color, fontSize = NessieSize.sheetText.value.sp, fontFeatureSettings = "tnum",
            fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal,
        ),
        TextOverflow.Ellipsis, softWrap = false, maxLines = 1,
        constraints = Constraints(maxWidth = maxOf(1, room.toInt())),
    )

    private fun DrawScope.put(text: TextLayoutResult, left: Double, middle: Double) =
        drawText(text, topLeft = Offset(left.toFloat(), middle.toFloat() - text.size.height / 2f))

    /** The ground a heading stands on. */
    private fun DrawScope.plate(place: SheetBox, isSelected: Boolean) {
        if (isSelected) fill(place, palette.accentSoft)
        fill(SheetBox(place.right - 1, place.top, 1.0, place.height), palette.divider)
        fill(SheetBox(place.left, place.bottom - 1, place.width, 1.0), palette.divider)
    }

    private val SheetBox.middle: Double get() = top + height / 2

    // Cells

    fun DrawScope.ticked(view: SheetViewport, pane: SheetPane, records: NessieSheetRecords) {
        if (records.onTick == null) return
        for (row in pane.rows) {
            if (!records.isTicked(row)) continue
            fill(view.frame(NessieSheetRange(row, 1, row, view.columns.count), pane), palette.accentSoft)
        }
    }

    fun DrawScope.check(value: NessieSheetValue, frame: SheetBox) = within(frame) {
        val name = if (value.isOn) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff
        val color = if (value.isOn) palette.accent else palette.inkSubtle
        val left = frame.left + (frame.width - NessieSize.iconMd.toPx()) / 2
        symbol(name, NessieSize.iconMd, if (value.isPending) color.copy(alpha = NessieOpacity.pressed) else color,
            left, frame.middle)
    }

    fun DrawScope.choice(value: NessieSheetValue, frame: SheetBox, style: TextStyle) {
        val gap = NessieSpace.s4.toPx()
        val pad = NessieSpace.s8.toPx()
        val room = frame.width.toFloat() - 2 * gap
        if (value.text.isEmpty() || room <= 2 * pad) return
        val text = measurer.measure(
            value.text, style, TextOverflow.Ellipsis, softWrap = false, maxLines = 1,
            constraints = Constraints(maxWidth = maxOf(1, (room - 2 * pad).toInt())),
        )
        val height = minOf(frame.height.toFloat(), text.size.height + NessieSpace.s6.toPx())
        val left = frame.left.toFloat() + gap
        drawRoundRect(
            palette.surfacePressed, Offset(left, frame.middle.toFloat() - height / 2),
            Size(text.size.width + 2 * pad, height), CornerRadius(height / 2),
        )
        put(text, (left + pad).toDouble(), frame.middle)
    }

    // Headings

    fun DrawScope.heading(
        heading: NessieSheetRecords.Heading, place: SheetBox, clip: SheetBox, isSelected: Boolean, resizes: Boolean,
    ) = within(clip) {
        within(place) {
            plate(place, isSelected)
            val small = NessieSize.iconSm.toPx()
            val pad = NessieSpace.s8.toPx()
            var left = place.left + pad
            var right = place.right - pad - small
            symbol(NessieIconName.ChevronDown, NessieSize.iconSm, palette.inkSubtle, right, place.middle)
            heading.mark?.let {
                right -= small
                symbol(it, NessieSize.iconSm, palette.accent, right, place.middle)
            }
            heading.icon?.let {
                symbol(it, NessieSize.iconSm, palette.inkSubtle, left, place.middle)
                left += small + NessieSpace.s6.toPx()
            }
            val room = right - NessieSpace.s2.toPx() - left
            if (room > 0) put(words(heading.name, palette.ink, strong = true, room), left, place.middle)
            if (resizes) {
                val grip = SheetBox(
                    place.right - NessieSpace.s4.toPx(), place.middle - small / 2,
                    NessieSpace.s2.toPx().toDouble(), small.toDouble(),
                )
                fill(grip, palette.borderStrong)
            }
        }
    }

    private fun DrawScope.box(ticks: NessieSheetRecords.Ticks, place: SheetBox) {
        val name = when (ticks) {
            NessieSheetRecords.Ticks.None -> NessieIconName.CheckboxOff
            NessieSheetRecords.Ticks.Some -> NessieIconName.CheckboxMixed
            NessieSheetRecords.Ticks.All -> NessieIconName.CheckboxOn
        }
        val color = if (ticks == NessieSheetRecords.Ticks.None) palette.inkSubtle else palette.accent
        symbol(name, NessieSize.iconMd, color, place.left + NessieSpace.s8.toPx(), place.middle)
    }

    fun DrawScope.tick(row: Int, isTicked: Boolean, place: SheetBox, clip: SheetBox, isSelected: Boolean) =
        within(clip) {
            plate(place, isSelected)
            box(if (isTicked) NessieSheetRecords.Ticks.All else NessieSheetRecords.Ticks.None, place)
            val left = place.left + (NessieSpace.s8 + NessieSize.iconMd + NessieSpace.s4).toPx()
            val color = if (isSelected) palette.ink else palette.inkMuted
            put(words(row.toString(), color, strong = false, place.right - left), left, place.middle)
        }

    // Totals

    /** The box over the row boxes, and the line of totals. */
    fun DrawScope.totals(view: SheetViewport, records: NessieSheetRecords) {
        if (records.onTick != null) box(records.ticks, SheetBox(0.0, 0.0, view.rowHead, view.columnHead))
        if (view.footing <= 0) return
        val bar = SheetBox(0.0, view.height - view.footing, view.width, view.footing)
        fill(bar, palette.surfaceSunken)
        val done = HashSet<Int>()
        for (pane in view.panes) {
            for (column in pane.columns) {
                val width = view.columns.sizeOf(column)
                if (width <= 0 || !done.add(column)) continue
                val footing = records.footing(column) ?: continue
                val place = SheetBox(pane.origin.x + view.columns.offsetOf(column), bar.top, width, bar.height)
                within(SheetBox(pane.clip.left, bar.top, pane.clip.width, bar.height)) {
                    total(footing, place, records.onFooting != null)
                }
            }
        }
        fill(SheetBox(0.0, bar.top, bar.width, 1.0), palette.borderStrong)
    }

    private fun DrawScope.total(footing: NessieSheetRecords.Footing, place: SheetBox, canAsk: Boolean) {
        plate(place, isSelected = false)
        val pad = NessieSpace.s8.toPx()
        val room = place.width - 2 * pad
        if (footing.name.isEmpty()) {
            if (!canAsk) return
            val left = place.right - pad - NessieSize.iconSm.toPx()
            symbol(NessieIconName.Plus, NessieSize.iconSm, palette.inkSubtle, left, place.middle)
            return
        }
        // The answer is never cut short for the sake of its name.
        val answer = words(footing.text, palette.ink, strong = true, room)
        put(answer, place.right - pad - answer.size.width, place.middle)
        val rest = room - answer.size.width - NessieSpace.s6.toPx()
        if (rest > 0) put(words(footing.name, palette.inkSubtle, strong = false, rest), place.left + pad, place.middle)
    }
}

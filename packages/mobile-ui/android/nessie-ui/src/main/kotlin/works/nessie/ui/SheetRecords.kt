package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import kotlin.math.roundToInt

/**
 * What makes a sheet a table of records: columns with names instead of letters, rows that can be ticked and a
 * line of totals that stays at the bottom. Give it to [NessieSheetGrid] where every row is one thing and every
 * column says something about it. Without it the grid is a spreadsheet.
 *
 * Text in a table of records ends with an ellipsis at the edge of its own cell instead of running on over the
 * empty ones beside it, and any column's edge can be dragged, not only a selected one's.
 *
 * [footings] has one for each column, or none at all for a table without that line. [onTick] gets a row, or null
 * for the box over all of them. Leave it out where nothing can be done with ticked rows; the boxes are not
 * drawn then. [widths] is how narrow and how wide a column can be dragged.
 */
class NessieSheetRecords(
    val headings: List<Heading>,
    val labels: Labels,
    val onHeading: (Int) -> Unit,
    val footings: List<Footing> = emptyList(),
    val widths: ClosedFloatingPointRange<Double> = 60.0..2_000.0,
    val ticks: Ticks = Ticks.None,
    val isTicked: (Int) -> Boolean = { false },
    val onTick: ((Int?) -> Unit)? = null,
    val onFooting: ((Int) -> Unit)? = null,
) {
    /** The heading of one column: its name, what kind of values it holds, and the way the rows are sorted by it. */
    data class Heading(val name: String, val icon: NessieIconName? = null, val mark: NessieIconName? = null)

    /** What was worked out under one column, and the answer. Without words, a plus shows that it can be asked. */
    data class Footing(val name: String = "", val text: String = "")

    /** The box over all the row boxes. */
    enum class Ticks { None, Some, All }

    /** The words a screen reader says. The host gives them in the reader's language. */
    data class Labels(val tick: String, val tickAll: String, val footing: String)

    internal fun heading(column: Int): Heading? = headings.getOrNull(column - 1)
    internal fun footing(column: Int): Footing? = footings.getOrNull(column - 1)
}

/**
 * A field laid over one cell while its value is changed. The grid places it, keeps it with its cell while the
 * sheet scrolls, and says under it why a value was refused.
 */
class NessieSheetEditor(
    val cell: NessieSheetCell,
    val error: String? = null,
    val content: @Composable () -> Unit,
)

/** Where a cell is on the screen, and the part of the sheet that clips it. */
internal data class SheetPlace(val frame: SheetBox, val clip: SheetBox) {
    /** The field over the cell: at least as wide as the cell, and moved in from the edge it would cross. */
    fun field(narrowest: Double): SheetBox {
        val width = minOf(maxOf(frame.width, narrowest), maxOf(clip.width, frame.width))
        val left = minOf(frame.left, maxOf(clip.left, clip.right - width))
        return SheetBox(left, frame.top, width, frame.height)
    }

    /** In the lower half the field grows upwards, so what is under it stays on the screen. */
    val growsUp: Boolean get() = frame.top + frame.height / 2 > clip.top + clip.height / 2
}

/** A field is never narrower than this, however narrow its column is. */
internal val narrowestSheetField: Dp = NessieSize.touchTarget * 5

@Composable
internal fun SheetEditorFrame(editor: NessieSheetEditor, place: SheetPlace) {
    val density = LocalDensity.current
    val field = place.field(with(density) { narrowestSheetField.toPx().toDouble() })
    val clip = place.clip
    fun Double.dp() = with(density) { toFloat().toDp() }
    val down = if (place.growsUp) field.bottom - clip.bottom else field.top - clip.top
    Box(
        Modifier.absoluteOffset { IntOffset(clip.left.roundToInt(), clip.top.roundToInt()) }
            .size(clip.width.dp(), clip.height.dp())
            .clipToBounds(),
        contentAlignment = if (place.growsUp) Alignment.BottomStart else Alignment.TopStart,
    ) {
        Column(
            Modifier.absoluteOffset { IntOffset((field.left - clip.left).roundToInt(), down.roundToInt()) }
                .width(field.width.dp()),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        ) {
            if (place.growsUp) SheetRefusal(editor.error)
            Box(
                Modifier.fillMaxWidth().heightIn(min = field.height.dp())
                    .nessieElevation(NessieElevation.Floating, RoundedCornerShape(NessieRadius.md)),
                contentAlignment = Alignment.CenterStart,
            ) { editor.content() }
            if (!place.growsUp) SheetRefusal(editor.error)
        }
    }
}

@Composable
private fun SheetRefusal(error: String?) {
    if (error == null) return
    val shape = RoundedCornerShape(NessieRadius.lg)
    val ground = LocalNessiePalette.current.surface
    NessieNotice(
        error, Modifier.nessieElevation(NessieElevation.Floating, shape).background(ground, shape),
        tone = NessieTone.Danger,
    )
}

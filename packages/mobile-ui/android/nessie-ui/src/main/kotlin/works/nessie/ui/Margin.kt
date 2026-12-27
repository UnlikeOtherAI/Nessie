package works.nessie.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.offset

/**
 * The margin a part asks for when it stands on its own, among sections and rows that have theirs.
 * `Page`: from a screen or a sheet; in a section it reaches the edges. `Part`: from a section too,
 * which gives it the room of a row. `Row`: the same, for a part that is already as tall as a row.
 * `Block`: only that room, for `NessiePageMargin`, whose sides have the margin already.
 */
internal enum class NessieMargin(val section: Dp?, val sides: Boolean = true) {
    Page(null),
    Part(NessieSpace.s8),
    Row(NessieSpace.s0),
    Block(NessieSpace.s8, sides = false),
}

private data class MarginData(private val margin: NessieMargin) : ParentDataModifier {
    override fun Density.modifyParentData(parentData: Any?): Any = parentData ?: margin
}

/** Asks the screen, sheet or section around this part for its margin. A part given a modifier places itself. */
internal fun Modifier.nessieMargin(margin: NessieMargin = NessieMargin.Part): Modifier =
    if (this === Modifier) then(MarginData(margin)) else this

/** The margin this part asks for, when it stands directly in the container that measures it. */
internal val IntrinsicMeasurable.nessieMargin: NessieMargin? get() = parentData as? NessieMargin

/** Internal: the parts of a screen or a sheet, one under the other, each with the page margin it asks for. */
@Composable
internal fun MarginColumn(modifier: Modifier, spacing: Dp, content: @Composable ColumnScope.() -> Unit) {
    val side = look.margin
    Column(modifier) {
        Layout({ content() }) { measurables, constraints ->
            val margin = side.roundToPx()
            val gap = spacing.roundToPx()
            val loose = constraints.copy(minWidth = 0, minHeight = 0, maxHeight = Constraints.Infinity)
            val starts = measurables.map { if (it.nessieMargin?.sides == true) margin else 0 }
            val placeables = measurables.mapIndexed { index, part ->
                part.measure(loose.offset(horizontal = -2 * starts[index]))
            }
            val height = placeables.sumOf { it.height } + gap * (placeables.size - 1).coerceAtLeast(0)
            layout(constraints.maxWidth, constraints.constrainHeight(height)) {
                var top = 0
                placeables.forEachIndexed { index, placeable ->
                    placeable.placeRelative(starts[index], top)
                    top += placeable.height + gap
                }
            }
        }
    }
}

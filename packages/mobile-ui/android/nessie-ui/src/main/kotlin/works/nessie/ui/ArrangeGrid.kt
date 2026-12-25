package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.zIndex
import kotlin.math.roundToInt

/**
 * The arrangement for one width of the grid. [oneColumn] draws every tile across the whole width, where
 * only order and height can be changed.
 */
class NessieArrangeLayout(
    val minWidth: Dp,
    val columns: Int,
    val items: List<NessieArrangeItem>,
    val oneColumn: Boolean = false,
)

/** The host's words for the controls of an arrange grid. */
class NessieArrangeLabels(
    val move: String,
    val resize: String,
    val moveUp: String,
    val moveDown: String,
    val moveLeft: String,
    val moveRight: String,
    val wider: String,
    val narrower: String,
    val taller: String,
    val shorter: String,
)

private data class ArrangeDrag(val id: String, val resizing: Boolean, val offset: Offset = Offset.Zero)

/**
 * Tiles on a grid of columns that a person moves and resizes, by dragging or from each tile's menu.
 * While it is not being edited each tile is as tall as what it holds. The layout is chosen by width;
 * [onChange] hands back the chosen layout's place in the list and its new items. [actions] are the host's
 * own entries in a tile's menu, after the moves.
 */
@Composable
fun NessieArrangeGrid(
    layouts: List<NessieArrangeLayout>,
    isEditing: Boolean,
    labels: NessieArrangeLabels,
    onChange: (Int, List<NessieArrangeItem>) -> Unit,
    modifier: Modifier = Modifier,
    actions: (String) -> List<NessieMenuItem> = { emptyList() },
    content: @Composable (String) -> Unit,
) {
    var drag by remember { mutableStateOf<ArrangeDrag?>(null) }
    val density = LocalDensity.current
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val index = layouts.indices.filter { layouts[it].minWidth <= maxWidth }.maxByOrNull { layouts[it].minWidth }
            ?: layouts.indices.minByOrNull { layouts[it].minWidth }
            ?: return@BoxWithConstraints
        val layout = layouts[index]
        val gap = with(density) { NessieSpace.s12.toPx() }
        val unit = with(density) { (NessieSize.gridRow + NessieSpace.s12).toPx() }
        val cell = (constraints.maxWidth - gap * (layout.columns - 1)) / layout.columns + gap

        fun resized(item: NessieArrangeItem, offset: Offset): List<NessieArrangeItem> {
            val across = if (layout.oneColumn) 0 else (offset.x * direction / cell).roundToInt()
            return arrangeResized(
                layout.items, item.id, item.width + across, item.height + (offset.y / unit).roundToInt(),
                layout.columns,
            )
        }

        fun finish(item: NessieArrangeItem) {
            val held = drag ?: return
            drag = null
            val next = if (held.resizing) resized(item, held.offset) else {
                val across = if (layout.oneColumn) 0 else (held.offset.x * direction / cell).roundToInt()
                arrangeDropped(
                    layout.items, item.id, item.column + across,
                    item.row + (held.offset.y / unit).roundToInt(), layout.columns,
                )
            }
            if (next != layout.items) onChange(index, next)
        }

        val held = drag
        // A resize is drawn as it is dragged; a move follows the finger and lands when it is let go.
        val shown = layout.items.firstOrNull { held?.resizing == true && it.id == held.id }
            ?.let { resized(it, checkNotNull(held).offset) } ?: layout.items
        val order = arrangeOrder(shown)
        CompositionLocalProvider(LocalNessieCardFills provides true) {
            ArrangeFrames(order, layout.columns, layout.oneColumn, exact = isEditing) {
                for (item in order) {
                    key(item.id) {
                        val source = layout.items.firstOrNull { it.id == item.id } ?: item
                        // One view per tile, whatever the host's content is made of.
                        if (!isEditing) Column { content(item.id) }
                        else ArrangeTile(
                            item = item,
                            labels = labels,
                            moves = arrangeMoves(layout, source, labels) { onChange(index, it) },
                            actions = actions(item.id),
                            offset = held?.takeIf { it.id == item.id && !it.resizing }?.offset,
                            onDrag = { resizing, by ->
                                val before = drag?.takeIf { it.id == item.id }?.offset ?: Offset.Zero
                                drag = ArrangeDrag(item.id, resizing, before + by)
                            },
                            onDrop = { finish(source) },
                        ) { content(item.id) }
                    }
                }
            }
        }
    }
}

private fun arrangeMoves(
    layout: NessieArrangeLayout, item: NessieArrangeItem, labels: NessieArrangeLabels,
    change: (List<NessieArrangeItem>) -> Unit,
): List<NessieMenuItem> {
    fun entry(title: String, icon: NessieIconName, next: List<NessieArrangeItem>) =
        NessieMenuItem(title, icon, enabled = next != layout.items) { change(next) }
    fun step(step: NessieArrangeStep) = arrangeStepped(layout.items, item.id, step, layout.columns)
    fun size(across: Int, down: Int) =
        arrangeResized(layout.items, item.id, item.width + across, item.height + down, layout.columns)
    val wide = !layout.oneColumn
    return listOfNotNull(
        entry(labels.moveUp, NessieIconName.ArrowUp, step(NessieArrangeStep.Up)),
        entry(labels.moveDown, NessieIconName.ArrowDown, step(NessieArrangeStep.Down)),
        if (wide) entry(labels.moveLeft, NessieIconName.ArrowLeft, step(NessieArrangeStep.Left)) else null,
        if (wide) entry(labels.moveRight, NessieIconName.ArrowRight, step(NessieArrangeStep.Right)) else null,
        if (wide) entry(labels.wider, NessieIconName.Plus, size(1, 0)) else null,
        if (wide) entry(labels.narrower, NessieIconName.Minus, size(-1, 0)) else null,
        entry(labels.taller, NessieIconName.Plus, size(0, 1)),
        entry(labels.shorter, NessieIconName.Minus, size(0, -1)),
    )
}

@Composable
private fun ArrangeHandle(
    icon: NessieIconName, label: String, moves: List<NessieMenuItem>, modifier: Modifier,
    onDrag: (Offset) -> Unit, onDrop: () -> Unit,
) {
    val drag by rememberUpdatedState(onDrag)
    val drop by rememberUpdatedState(onDrop)
    Box(
        modifier
            .size(NessieSize.touchTarget)
            .pointerInput(Unit) {
                detectDragGestures(onDragEnd = { drop() }, onDragCancel = { drop() }) { change, by ->
                    change.consume()
                    drag(by)
                }
            }
            .semantics {
                contentDescription = label
                customActions = moves.filter { it.enabled }.map {
                    CustomAccessibilityAction(it.title) {
                        it.onClick()
                        true
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        NessieIcon(icon, color = NessieColorRole.InkMuted)
    }
}

@Composable
private fun ArrangeTile(
    item: NessieArrangeItem,
    labels: NessieArrangeLabels,
    moves: List<NessieMenuItem>,
    actions: List<NessieMenuItem>,
    offset: Offset?,
    onDrag: (Boolean, Offset) -> Unit,
    onDrop: () -> Unit,
    content: @Composable () -> Unit,
) {
    val at = offset?.let { IntOffset(it.x.roundToInt(), it.y.roundToInt()) } ?: IntOffset.Zero
    Box(
        Modifier
            .zIndex(if (offset != null) 1f else 0f)
            .offset { at }
            .fillMaxSize()
            .clipToBounds()
            .background(LocalNessiePalette.current.surface),
    ) {
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ArrangeHandle(
                    NessieIconName.Grip, "${labels.move}, ${item.title}", moves, Modifier,
                    onDrag = { onDrag(false, it) }, onDrop = onDrop,
                )
                NessieText(
                    item.title, Modifier.weight(1f), role = NessieTextRole.CaptionStrong,
                    color = NessieColorRole.InkMuted, maxLines = 1,
                )
                NessieMoreButton(listOf(moves, actions))
            }
            Box(Modifier.weight(1f).fillMaxWidth().clipToBounds()) { content() }
        }
        ArrangeHandle(
            NessieIconName.Expand, "${labels.resize}, ${item.title}", moves, Modifier.align(Alignment.BottomEnd),
            onDrag = { onDrag(true, it) }, onDrop = onDrop,
        )
    }
}

/**
 * Places the tiles, given in reading order. While edited every tile has exactly its cells; otherwise a tile
 * is as tall as what it holds and sits under the tiles already in its columns.
 */
@Composable
private fun ArrangeFrames(
    items: List<NessieArrangeItem>, columns: Int, oneColumn: Boolean, exact: Boolean,
    content: @Composable () -> Unit,
) {
    Layout(content, Modifier.fillMaxWidth()) { measurables, constraints ->
        val gap = NessieSpace.s12.roundToPx()
        val unit = NessieSize.gridRow.roundToPx() + gap
        val cell = (constraints.maxWidth - gap * (columns - 1)) / columns.toFloat()
        val bottoms = IntArray(maxOf(columns, 1))
        val placed = measurables.zip(items).map { (measurable, item) ->
            val left = if (oneColumn) 0 else item.column.coerceIn(0, columns - 1)
            val span = if (oneColumn) columns else item.width.coerceIn(1, columns - left)
            val wide = (cell * span + gap * (span - 1)).roundToInt()
            val under = (left until left + span).maxOf { bottoms[it] }
            val top = if (exact && !oneColumn) item.row * unit else under
            val child = measurable.measure(
                if (exact) Constraints.fixed(wide, maxOf(item.height * unit - gap, 0))
                else Constraints(minWidth = wide, maxWidth = wide),
            )
            for (column in left until left + span) bottoms[column] = top + child.height + gap
            Triple(child, (left * (cell + gap)).roundToInt(), top)
        }
        val height = maxOf((bottoms.maxOrNull() ?: 0) - gap, 0)
        layout(constraints.maxWidth, height) {
            for ((child, x, y) in placed) child.placeRelative(x, y)
        }
    }
}

package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex

/** The blocks a place holds, the email's gap between them. */
@Composable
internal fun EmailSlot(slot: NessieEmailNode.Slot, modifier: Modifier) {
    val editing = LocalEmailEditing.current
    val blocks = slot.blocks.filter { editing != null || it.nodes.isNotEmpty() }
    Column(
        modifier.fillMaxWidth().emailSlotFrame(slot.id, slot.refuses),
        Arrangement.spacedBy((LocalEmailDrawing.current.page?.gap ?: 0f).dp),
    ) {
        blocks.forEachIndexed { index, block ->
            key(block.id) { EmailBlock(block, NessieEmailPlace(slot.id, index), blocks.size) }
        }
        if (editing != null && blocks.isEmpty()) EmailControls { EmailEmptySlot(slot.id, editing) }
    }
}

/** Reports where a place is while the email is edited. */
@Composable
internal fun Modifier.emailSlotFrame(id: String, refuses: List<String>): Modifier {
    if (LocalEmailEditing.current == null) return this
    val frames = LocalEmailFrames.current
    val inside = LocalEmailInside.current
    DisposableEffect(id) { onDispose { frames.slots.remove(id) } }
    return onGloballyPositioned { frames.slots[id] = EmailFrames.Slot(refuses, inside, it) }
}

/** A column, card or section with nothing in it yet: the one tap that puts something there. */
@Composable
private fun EmailEmptySlot(slot: String, editing: NessieEmailEditor) {
    val palette = LocalNessiePalette.current
    val place = NessieEmailPlace(slot, 0)
    val aimed = LocalEmailMarks.current.place == place
    val shape = RoundedCornerShape(NessieRadius.sm)
    Box(
        Modifier.fillMaxWidth().heightIn(min = NessieSize.touchTarget).clip(shape)
            .background(palette.surface.copy(alpha = NessieOpacity.pressed))
            .clickable(role = Role.Button) { editing.onAdd(place) }
            .semantics { contentDescription = editing.labels.add }
            .drawBehind {
                val line = (if (aimed) NessieSpace.s2 else NessieSize.borderWidth).toPx()
                val dashes = PathEffect.dashPathEffect(floatArrayOf(NessieSpace.s4.toPx(), NessieSpace.s4.toPx()))
                drawRoundRect(
                    if (aimed) palette.accent else palette.borderStrong, Offset(line / 2, line / 2),
                    Size(size.width - line, size.height - line), CornerRadius(NessieRadius.sm.toPx()),
                    Stroke(line, pathEffect = dashes.takeIf { !aimed }),
                )
            },
        Alignment.Center,
    ) { NessieIcon(NessieIconName.Plus, color = NessieColorRole.Accent) }
}

/** One block: only drawn in a preview; in an editor also selected, dragged and added beside. */
@Composable
internal fun EmailBlock(block: NessieEmailBlock, place: NessieEmailPlace, count: Int, modifier: Modifier = Modifier) {
    val editing = LocalEmailEditing.current
    if (editing == null) {
        EmailStack(block.nodes, modifier)
        return
    }
    val inside = LocalEmailInside.current
    CompositionLocalProvider(
        LocalEmailInside provides inside + block.id,
        LocalEmailBlock provides EmailBlockRef(block.id, editing.labels.name(block.type)),
    ) { EmailEditedBlock(block, place, count, inside.size, editing, modifier) }
}

@Composable
private fun EmailEditedBlock(
    block: NessieEmailBlock,
    place: NessieEmailPlace,
    count: Int,
    depth: Int,
    editing: NessieEmailEditor,
    modifier: Modifier,
) {
    val frames = LocalEmailFrames.current
    val marks = LocalEmailMarks.current
    val isSelected = editing.selection == block.id
    val select by rememberUpdatedState(editing.onSelect)
    val name = LocalEmailBlock.current.name
    DisposableEffect(block.id) { onDispose { frames.blocks.remove(block.id) } }
    val said: SemanticsPropertyReceiver.() -> Unit = {
        contentDescription = listOf(name, block.words).filter { it.isNotEmpty() }.joinToString(", ")
        role = Role.Button
        selected = isSelected
        onClick {
            editing.onSelect(block.id)
            true
        }
        customActions = editing.actions(block.id).map { action ->
            CustomAccessibilityAction(action.label) {
                action.run()
                true
            }
        }
    }
    // A block holding others, or being typed in, keeps its parts reachable; any other is one thing to a reader.
    val open = isSelected || block.slots.isNotEmpty()
    Box(modifier.fillMaxWidth().zIndex(if (block.holds(editing.selection)) 1f else 0f)) {
        Box(
            Modifier.fillMaxWidth()
                .onGloballyPositioned { frames.blocks[block.id] = EmailFrames.Block(block, place, depth, it) }
                .alpha(if (marks.dragging == block.id) NessieOpacity.disabled else 1f)
                .then(if (open) Modifier.semantics(properties = said) else Modifier.clearAndSetSemantics(said))
                .pointerInput(block.id) { detectTapGestures { select(block.id) } },
        ) {
            if (block.nodes.isEmpty()) {
                EmailControls {
                    Box(Modifier.fillMaxWidth().heightIn(min = NessieSize.touchTarget), Alignment.Center) {
                        NessieText(name, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
                    }
                }
            } else {
                EmailStack(block.nodes)
            }
        }
        EmailControls { EmailBlockMarks(place, count, isSelected, editing) }
    }
}

/** Everything drawn round a block without taking room in the email: its outline, the ways to add, the drop line. */
@Composable
private fun BoxScope.EmailBlockMarks(
    place: NessieEmailPlace,
    count: Int,
    isSelected: Boolean,
    editing: NessieEmailEditor,
) {
    val accent = LocalNessiePalette.current.accent
    val aimed = LocalEmailMarks.current.place
    val below = NessieEmailPlace(place.slot, place.index + 1)
    val isLast = place.index == count - 1
    if (isSelected) {
        Box(Modifier.matchParentSize().drawBehind {
            val line = NessieSpace.s2.toPx()
            val out = NessieSpace.s4.toPx() - line / 2
            val around = Size(size.width + out * 2, size.height + out * 2)
            drawRect(accent, Offset(-out, -out), around, style = Stroke(line))
        })
    }
    if (aimed == place) {
        EmailDropLine(Modifier.matchParentSize().emailEdge(top = true))
    } else if (isSelected) {
        EmailAdd(editing.labels.addAbove, Modifier.matchParentSize().emailEdge(top = true, out = NessieSpace.s12)) {
            editing.onAdd(place)
        }
    }
    if (isLast && aimed == below) {
        EmailDropLine(Modifier.matchParentSize().emailEdge(top = false))
    } else if (isSelected) {
        EmailAdd(editing.labels.addBelow, Modifier.matchParentSize().emailEdge(top = false, out = NessieSpace.s12)) {
            editing.onAdd(below)
        }
    }
}

/**
 * Centres what it draws on one edge of the block, over whatever is there and as large as it likes. `out` moves
 * it outside, where it does not cover the words being typed.
 */
private fun Modifier.emailEdge(top: Boolean, out: Dp = 0.dp): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(Constraints(maxWidth = constraints.maxWidth))
    layout(constraints.maxWidth, constraints.maxHeight) {
        val edge = if (top) -out.roundToPx() else constraints.maxHeight + out.roundToPx()
        placeable.place((constraints.maxWidth - placeable.width) / 2, edge - placeable.height / 2)
    }
}

@Composable
private fun EmailDropLine(modifier: Modifier) {
    Box(
        modifier.fillMaxWidth().height(NessieSpace.s4)
            .background(LocalNessiePalette.current.accent, RoundedCornerShape(NessieRadius.full)),
    )
}

@Composable
private fun EmailAdd(label: String, modifier: Modifier, onAdd: () -> Unit) {
    val palette = LocalNessiePalette.current
    Box(
        modifier.size(NessieSize.touchTarget).clip(CircleShape).clickable(role = Role.Button, onClick = onAdd)
            .semantics { contentDescription = label },
        Alignment.Center,
    ) {
        Box(Modifier.size(NessieSpace.s24).background(palette.accent, CircleShape), Alignment.Center) {
            NessieIcon(NessieIconName.Plus, size = NessieIconSize.Sm, tint = palette.onAccent)
        }
    }
}

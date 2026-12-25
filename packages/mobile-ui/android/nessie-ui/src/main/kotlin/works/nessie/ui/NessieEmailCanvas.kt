package works.nessie.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** How wide the reader's screen is taken to be. */
enum class NessieEmailWidth { Phone, Wide }

/**
 * An email as its reader sees it, always in its own light colours. With an `editor` its blocks are selected, typed
 * in, added beside and dragged; without one it is a picture of the email that a screen reader can read.
 *
 * `pictures` are the ones fetched so far, by the names the page gives them; the rest wait as grey frames.
 */
@Composable
fun NessieEmailCanvas(
    page: NessieEmailPage,
    width: NessieEmailWidth,
    modifier: Modifier = Modifier,
    pictures: Map<String, ImageBitmap> = emptyMap(),
    editor: NessieEmailEditor? = null,
) {
    val density = LocalDensity.current
    BoxWithConstraints(modifier.fillMaxWidth().background(emailColor(page.background)), Alignment.TopCenter) {
        val scale = emailScale(maxWidth.value, page.reach(width))
        if (editor == null) {
            EmailPage(page, width, scale, density, pictures)
        } else {
            EmailEditable(editor) { EmailPage(page, width, scale, density, pictures) }
        }
    }
}

/** Follows a block picked up by a long press over the canvas and hands the host the place it was let go in. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun EmailEditable(editor: NessieEmailEditor, content: @Composable () -> Unit) {
    val current by rememberUpdatedState(editor)
    val frames = remember { EmailFrames() }
    val view = remember { BringIntoViewRequester() }
    val scope = rememberCoroutineScope()
    var dragging by remember { mutableStateOf<NessieEmailBlock?>(null) }
    var place by remember { mutableStateOf<NessieEmailPlace?>(null) }
    val gestures = Modifier.pointerInput(Unit) { detectTapGestures { current.onSelect(null) } }.pointerInput(Unit) {
        fun end(move: Boolean) {
            val block = dragging
            val target = place
            dragging = null
            place = null
            if (move && block != null && target != null) current.onMove(block.id, target)
        }
        detectDragGesturesAfterLongPress(
            onDragStart = { point ->
                // Holding the words being typed picks words, not their block.
                dragging = frames.blockAt(point)?.takeIf { it.id != current.selection || !it.isTyped }
            },
            onDragEnd = { end(move = true) },
            onDragCancel = { end(move = false) },
        ) { change, _ ->
            val block = dragging ?: return@detectDragGesturesAfterLongPress
            val point = change.position
            place = emailDropPlace(point, block.id, block.type, frames.laidOut())
            // What is just past the edge of the screen comes into it, so a long email is crossed in one drag.
            val reach = NessieSize.touchTarget.toPx() * 2
            scope.launch { view.bringIntoView(Rect(point - Offset(0f, reach), point + Offset(1f, reach))) }
        }
    }
    CompositionLocalProvider(
        LocalEmailEditing provides editor,
        LocalEmailFrames provides frames,
        LocalEmailMarks provides EmailMarks(dragging?.id, place),
    ) {
        Box(
            Modifier.fillMaxWidth().bringIntoViewRequester(view).onGloballyPositioned { frames.canvas = it }
                .then(gestures),
            Alignment.TopCenter,
        ) { content() }
    }
}

/** The email at one size: its card of blocks and the footer under it. */
@Composable
internal fun EmailPage(
    page: NessieEmailPage,
    width: NessieEmailWidth,
    scale: Float,
    controls: Density,
    pictures: Map<String, ImageBitmap>,
    modifier: Modifier = Modifier,
) {
    val drawing = EmailDrawing(page, width == NessieEmailWidth.Phone, pictures, controls = controls)
    // Nothing of the phone's own look reaches into an email: not its dark colours, its direction nor its text size.
    CompositionLocalProvider(
        LocalNessieTheme provides NessieThemes.light,
        LocalLayoutDirection provides LayoutDirection.Ltr,
    ) {
        NessieScope(NessieScopeKind.Content) {
            EmailScaled(drawing, scale) {
                Column(
                    modifier.padding(vertical = page.marginY.dp)
                        .width(minOf(page.reach(width) - page.marginX * 2, page.width).dp),
                ) {
                    EmailCard(page, drawing)
                    val side = page.footerPaddingX.dp
                    EmailStack(listOf(page.footer), Modifier.padding(start = side, end = side, top = page.marginY.dp))
                }
            }
        }
    }
}

@Composable
private fun EmailCard(page: NessieEmailPage, drawing: EmailDrawing) {
    val editing = LocalEmailEditing.current
    val blocks = page.blocks.filter { editing != null || it.nodes.isNotEmpty() }
    val padding = if (drawing.phone) page.cardPaddingPhone else page.cardPadding
    val spaces = emailRowSpaces(blocks.map { it.isWide }, padding, page.gap)
    val shape = RoundedCornerShape(page.cardRadius.dp)
    // A band meets the card's edges, so the card cuts it to its corners; an editor leaves its handles whole instead.
    val own = if (editing == null) Modifier.clip(shape) else Modifier
    val card = own.emailSlotFrame(NessieEmailPlace.ROOT, emptyList()).fillMaxWidth()
    Column(card.background(emailColor(page.cardColor), shape)) {
        blocks.forEachIndexed { index, block ->
            key(block.id) {
                val space = spaces[index]
                EmailBlock(
                    block, NessieEmailPlace(NessieEmailPlace.ROOT, index), blocks.size,
                    Modifier.padding(space.side.dp, space.top.dp, space.side.dp, space.bottom.dp),
                )
            }
        }
        if (editing != null) {
            EmailControls { EmailEnd(blocks.size, editing) }
        } else if (blocks.isEmpty()) {
            Box(Modifier.height((padding * 2).dp))
        }
    }
}

/** The way to add after everything else, and what to do with an email that has nothing in it. */
@Composable
private fun EmailEnd(count: Int, editing: NessieEmailEditor) {
    Column(
        Modifier.fillMaxWidth().padding(NessieSpace.s16), Arrangement.spacedBy(NessieSpace.s8),
        Alignment.CenterHorizontally,
    ) {
        if (count == 0) {
            NessieText(
                editing.labels.empty, role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
                textAlign = TextAlign.Center,
            )
        }
        NessieButton(
            editing.labels.add, { editing.onAdd(NessieEmailPlace(NessieEmailPlace.ROOT, count)) },
            icon = NessieIconName.Plus, variant = NessieButtonVariant.Plain,
        )
    }
}

package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics

/** Which side of a conversation a message stands on. */
enum class NessieMessageSide {
    /** A row across the page under the author's name, as in a team's channel. */
    Row,

    /** The reader's own, on the right, without their name and picture. */
    Mine,

    /** Somebody else's, on the left, where only two talk. */
    Theirs,

    /** Somebody else's, on the left, with who it is, where more than two talk. */
    TheirsNamed,
}

/** Inside a bubble a long press opens the message's menu, so its words cannot be selected. */
internal val LocalNessieInBubble = staticCompositionLocalOf { false }

private const val BUBBLE_SHARE = 0.84f

/**
 * The words of a message in a bubble as wide as they are, up to most of the column: the reader's own
 * on the accent, anybody else's on the raised surface. Cards and files stand outside it.
 */
@Composable
fun NessieBubble(isMine: Boolean, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val palette = LocalNessiePalette.current
    // Every word and link inside is drawn from the palette, so on the accent they take its ink.
    val inside = if (!isMine) palette else palette.copy(
        ink = palette.onAccent, inkMuted = palette.onAccent, inkSubtle = palette.onAccent, link = palette.onAccent,
        surfaceRaised = palette.onAccent.copy(alpha = 0.16f), divider = palette.onAccent.copy(alpha = 0.3f),
    )
    CompositionLocalProvider(LocalNessiePalette provides inside, LocalNessieInBubble provides true) {
        Column(
            modifier
                .layout { measurable, constraints ->
                    val share = (constraints.maxWidth * BUBBLE_SHARE).toInt()
                    val room = minOf(share, NessieSize.readableWidth.roundToPx())
                    val placed = measurable.measure(constraints.copy(minWidth = 0, maxWidth = room))
                    layout(placed.width, placed.height) { placed.place(0, 0) }
                }
                .background(
                    if (isMine) palette.accent else palette.surfaceRaised, RoundedCornerShape(look.bubbleRadius))
                .padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            content = content,
        )
    }
}

/** A message on its side of the conversation. A long press on it opens its menu. */
@Composable
internal fun NessieTalkRow(
    side: NessieMessageSide,
    author: String,
    time: String,
    avatar: @Composable () -> Unit,
    modifier: Modifier,
    note: String?,
    state: NessieMessageState,
    isHighlighted: Boolean,
    menu: List<List<NessieMenuItem>>,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalNessiePalette.current
    val haptics = LocalHapticFeedback.current
    val strings = LocalNessieStrings.current
    val named = side == NessieMessageSide.TheirsNamed
    var isOpen by remember { mutableStateOf(false) }
    val press = if (menu.isEmpty()) Modifier else Modifier
        .pointerInput(Unit) {
            detectTapGestures(onLongPress = {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                isOpen = true
            })
        }
        .semantics {
            onLongClick(strings.more) {
                isOpen = true
                true
            }
        }
    Row(
        modifier
            .fillMaxWidth()
            .background(if (isHighlighted) palette.accentSoft else Color.Transparent)
            .alpha(if (state == NessieMessageState.Sending) NessieOpacity.disabled else 1f)
            .padding(horizontal = look.margin, vertical = NessieSpace.s6),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.Top,
    ) {
        if (named) avatar()
        Box(Modifier.weight(1f).then(press)) {
            Column(
                Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                horizontalAlignment = if (side == NessieMessageSide.Mine) Alignment.End else Alignment.Start,
            ) {
                Row(
                    Modifier.padding(horizontal = NessieSpace.s4),
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
                ) {
                    if (named) NessieText(author, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkMuted)
                    if (time.isNotEmpty()) {
                        NessieText(time, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                    }
                    if (note != null) NessieText(note, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                }
                content()
            }
            NessieMenuPopover(isOpen, menu) { isOpen = false }
        }
    }
}

package works.nessie.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** One action behind a row. Every swipe action must also be reachable another way: a menu, the detail screen. */
class NessieSwipeAction(
    val title: String,
    val icon: NessieIconName,
    val tone: NessieTone = NessieTone.Accent,
    val onClick: () -> Unit,
)

private val actionWidth = NessieSize.avatarXl + NessieSpace.s8
private const val ACTIONS_PER_SIDE = 2

/**
 * A row with actions behind it, shown by dragging the row sideways. `leading` actions sit under the
 * start edge and `trailing` under the end edge, at most two a side. Assistive technology gets the
 * same actions by name.
 */
@Composable
fun NessieSwipeRow(
    modifier: Modifier = Modifier,
    leading: List<NessieSwipeAction> = emptyList(),
    trailing: List<NessieSwipeAction> = emptyList(),
    content: @Composable () -> Unit,
) {
    val palette = LocalNessiePalette.current
    val scope = rememberCoroutineScope()
    val before = leading.take(ACTIONS_PER_SIDE)
    val after = trailing.take(ACTIONS_PER_SIDE)
    val step = with(LocalDensity.current) { actionWidth.toPx() }
    val start = before.size * step
    val end = after.size * step
    val offset = remember { Animatable(0f) }
    val settle: (Float) -> Unit = { to ->
        scope.launch { offset.animateTo(to, tween(NessieMotion.base, easing = NessieMotion.easing)) }
    }
    val tile: @Composable (NessieSwipeAction) -> Unit = { action ->
        NessiePressable(
            {
                settle(0f)
                action.onClick()
            },
            Modifier.width(actionWidth).fillMaxHeight().background(palette.toneFill(action.tone)),
            feedback = NessieFeedback.Fade,
            label = action.title,
            contentAlignment = Alignment.Center,
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                NessieIcon(action.icon, tint = palette.onAccent)
                NessieText(action.title, role = NessieTextRole.Micro, tint = palette.onAccent, maxLines = 1)
            }
        }
    }
    val spoken = (before + after).map { action ->
        CustomAccessibilityAction(action.title) {
            action.onClick()
            true
        }
    }
    Box(modifier.fillMaxWidth().clipToBounds().semantics { customActions = spoken }) {
        // Behind a closed row nothing is drawn, so its colour never shows at the edge of a rounded one.
        Row(Modifier.matchParentSize().drawWithContent { if (offset.value != 0f) drawContent() }) {
            for (action in before) tile(action)
            Spacer(Modifier.weight(1f))
            for (action in after) tile(action)
        }
        Box(
            Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .background(LocalNessieRowFill.current.takeOrElse { palette.surface })
                .draggable(
                    state = rememberDraggableState { delta ->
                        scope.launch { offset.snapTo((offset.value + delta).coerceIn(-end, start)) }
                    },
                    orientation = Orientation.Horizontal,
                    reverseDirection = LocalLayoutDirection.current == LayoutDirection.Rtl,
                    onDragStopped = {
                        val at = offset.value
                        settle(
                            when {
                                at > start / 2 && start > 0 -> start
                                at < -end / 2 && end > 0 -> -end
                                else -> 0f
                            },
                        )
                    },
                ),
        ) {
            content()
        }
    }
}

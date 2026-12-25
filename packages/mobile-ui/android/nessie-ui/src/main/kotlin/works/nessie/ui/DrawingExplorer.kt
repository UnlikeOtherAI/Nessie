package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput

/**
 * A drawing of [size] that fills its space: drag to move, pinch or press to zoom. It draws itself for every view of
 * it, so it stays sharp at any size. [onTap] gets the place of a tap in the drawing's own units.
 *
 * One that [reads] downwards opens at its top, as wide as the space, instead of showing all of it.
 */
@Composable
internal fun DrawingExplorer(
    size: Size,
    modifier: Modifier = Modifier,
    labels: NessieWorkflowLabels? = null,
    ceiling: Float = 2f,
    reads: Boolean = false,
    onTap: (Offset) -> Unit = {},
    picture: @Composable BoxScope.(WorkflowViewport) -> Unit,
) {
    val tap by rememberUpdatedState(onTap)
    BoxWithConstraints(modifier.fillMaxSize()) {
        val room = Offset(maxWidth.value, maxHeight.value)
        val start = if (reads) WorkflowViewport.top(size, room) else null
        val whole = WorkflowViewport.fit(Rect(Offset.Zero, size), room, NessieSpace.s16.value, 0.01f)
        val lowest = minOf(0.2f, whole.zoom)
        // A page that grew while it was being read stays where it is.
        var view by remember(if (reads) room to size.width else whole) {
            mutableStateOf(start ?: whole)
        }
        val gestures = Modifier
            .pointerInput(whole) {
                detectTransformGestures { pivot, pan, zoom, _ ->
                    val next = view.scaled(view.zoom * zoom, pivot / density, lowest, ceiling)
                    view = next.copy(offset = next.offset + pan / density)
                }
            }
            .pointerInput(whole) {
                detectTapGestures { point -> tap(view.world(point / density)) }
            }
        Box(Modifier.matchParentSize().clipToBounds().then(gestures)) { picture(view) }
        if (labels != null) {
            WorkflowZoomBar(
                view, labels, room / 2f,
                // Solid: the drawing runs underneath it.
                Modifier.align(Alignment.BottomStart).padding(NessieSpace.s8)
                    .nessieElevation(NessieElevation.Floating, RoundedCornerShape(NessieRadius.md))
                    .background(LocalNessiePalette.current.surface, RoundedCornerShape(NessieRadius.md)),
                floor = lowest, ceiling = ceiling, onFit = { view = start ?: whole },
            ) { view = it }
        }
    }
}

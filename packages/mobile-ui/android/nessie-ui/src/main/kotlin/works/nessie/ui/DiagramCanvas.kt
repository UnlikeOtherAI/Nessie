package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp

/**
 * A picture to read: the canvas places the boxes itself.
 *
 * [onOpen] gets the id of a tapped node that opens; [onExpand] answers a tap anywhere else on a fitted picture.
 * An explorable picture fills the space [modifier] gives it.
 */
@Composable
fun NessieWorkflowCanvas(
    diagram: NessieDiagram,
    labels: NessieWorkflowLabels,
    modifier: Modifier = Modifier,
    style: NessieDiagramStyle = NessieDiagramStyle.Fitted,
    onOpen: ((String) -> Unit)? = null,
    onExpand: (() -> Unit)? = null,
) {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    // Measured and placed once, so moving the picture never lays it out again.
    val words = remember(diagram, density, measurer) { DiagramWords(diagram, measurer, density) }
    val layout = remember(words) { DiagramLayout.of(diagram, words.sizes) }
    if (style == NessieDiagramStyle.Fitted) FittedDiagram(diagram, words, layout, modifier, onOpen, onExpand)
    else ExplorableDiagram(diagram, words, layout, labels, modifier, onOpen)
}

@Composable
private fun FittedDiagram(
    diagram: NessieDiagram, words: DiagramWords, layout: DiagramLayout, modifier: Modifier,
    onOpen: ((String) -> Unit)?, onExpand: (() -> Unit)?,
) {
    val palette = LocalNessiePalette.current
    val open by rememberUpdatedState(onOpen)
    val expand by rememberUpdatedState(onExpand)
    BoxWithConstraints(
        modifier.fillMaxWidth().clip(RoundedCornerShape(NessieRadius.lg)).background(palette.surfaceSunken),
    ) {
        val width = maxWidth.value
        val height = fittedHeight(layout.size, width)
        val view = WorkflowViewport.fit(
            Rect(Offset.Zero, layout.size), Offset(width, height), NessieSpace.s12.value, 0.05f)
        val taps = Modifier.pointerInput(layout, view) {
            detectTapGestures { point ->
                // A box too small to hit with a finger is not a button; the larger picture is.
                val node = layout.opening(diagram, view.world(point / density), view.zoom)
                val opened = open
                if (node != null && opened != null) opened(node) else expand?.invoke()
            }
        }
        DiagramPicture(diagram, words, layout, view, Modifier.fillMaxWidth().height(height.dp).then(taps), onOpen)
    }
}

@Composable
private fun ExplorableDiagram(
    diagram: NessieDiagram, words: DiagramWords, layout: DiagramLayout, labels: NessieWorkflowLabels,
    modifier: Modifier, onOpen: ((String) -> Unit)?,
) {
    val open by rememberUpdatedState(onOpen)
    DrawingExplorer(
        layout.size, modifier.background(LocalNessiePalette.current.surfaceSunken), labels,
        onTap = { point -> layout.opening(diagram, point, null)?.let { open?.invoke(it) } },
    ) { view -> DiagramPicture(diagram, words, layout, view, Modifier.matchParentSize(), onOpen) }
}

/** The drawing, and the same nodes as elements a screen reader walks through. */
@Composable
private fun DiagramPicture(
    diagram: NessieDiagram, words: DiagramWords, layout: DiagramLayout, view: WorkflowViewport,
    modifier: Modifier, onOpen: ((String) -> Unit)?,
) {
    val palette = LocalNessiePalette.current
    Box(modifier.clipToBounds().semantics {
        contentDescription = diagram.name
        isTraversalGroup = true
    }) {
        Canvas(Modifier.matchParentSize()) {
            drawDiagram(diagram, words, layout, view, palette)
        }
        diagram.nodes.forEach { node ->
            layout.nodes[node.id]?.let { DiagramNodeWords(node, it, view, onOpen) }
        }
    }
}

@Composable
private fun BoxScope.DiagramNodeWords(
    node: NessieDiagramNode, rect: Rect, view: WorkflowViewport, onOpen: ((String) -> Unit)?,
) {
    val place = view.screen(rect.topLeft)
    val size = rect.size * view.zoom
    val spoken = listOf(node.title, node.caption).filter { it.isNotEmpty() }.joinToString(", ")
    Box(Modifier.align(AbsoluteAlignment.TopLeft).absoluteOffset(place.x.dp, place.y.dp)
        .size(size.width.dp, size.height.dp).semantics {
            contentDescription = spoken
            if (node.opens && onOpen != null) {
                role = Role.Button
                onClick {
                    onOpen(node.id)
                    true
                }
            }
        })
}

/** As tall as the picture is once it fits the width, up to the height of a canvas. */
internal fun fittedHeight(content: Size, width: Float): Float {
    val padding = 2 * NessieSpace.s12.value
    val zoom = ((width - padding) / maxOf(1f, content.width)).coerceIn(0.05f, 1f)
    return minOf(NessieSize.workflowHeight.value, content.height * zoom + padding)
}

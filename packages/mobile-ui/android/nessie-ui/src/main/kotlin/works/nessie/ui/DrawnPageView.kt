package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A place on a drawn page to scroll to: the box of that name. A new [turn] goes there again. */
data class NessieDrawnReach(val name: String, val turn: Int = 0)

/** A page that has been laid out, with what a screen reader stops at. */
private class DrawnShown(val scene: DrawnScene, val spots: List<DrawnSpot>)

/**
 * Shows a page that somebody else designed, a wireframe or an HTML file, drawn by the phone itself: fitted into its
 * column, or filling its space with pan and zoom. It keeps the page's own colours in light and dark.
 *
 * [pictures] are the ones the host could read for the document's own list. [labels] names the zoom buttons of an
 * explorable page. [reach] scrolls whatever a fitted page stands in to one of its boxes. [onAction] gets the name of
 * what was tapped.
 */
@Composable
fun NessieDrawnPage(
    document: NessieDrawnDocument,
    modifier: Modifier = Modifier,
    pictures: Map<String, ImageBitmap> = emptyMap(),
    label: String = "",
    style: NessieDiagramStyle = NessieDiagramStyle.Fitted,
    labels: NessieWorkflowLabels? = null,
    reach: NessieDrawnReach? = null,
    onAction: ((String) -> Unit)? = null,
) {
    val fonts = LocalFontFamilyResolver.current
    val act by rememberUpdatedState(onAction)
    var shown by remember { mutableStateOf<DrawnShown?>(null) }
    // Where the last tap was: a layer that it opens stands around it.
    var touched by remember { mutableFloatStateOf(0f) }
    val ground = remember(document) { document.page.fill?.let { VectorColors.read(it) } ?: Color.White }
    BoxWithConstraints(modifier.fillMaxWidth().semantics {
        isTraversalGroup = true
        if (label.isNotEmpty()) contentDescription = label
    }) {
        val width = maxWidth.value
        LaunchedEffect(document, width, pictures.keys, fonts) {
            val page = document.page
            val tall = shown?.scene?.size?.height ?: 0f
            val window = page.window ?: tall
            val top = if (page.layers.isEmpty()) 0f
            else (touched - window / 2).coerceIn(0f, maxOf(0f, tall - window))
            val sizes = pictures.mapValues { (_, image) -> Size(image.width.toFloat(), image.height.toFloat()) }
            shown = withContext(Dispatchers.Default) {
                val measurer = TextMeasurer(fonts, Density(DrawnLines.DETAIL, 1f), LayoutDirection.Ltr, 0)
                layOut(page, width, top, DrawnTextRuler(measurer, sizes))
            }
        }
        val now = shown
        if (now == null) {
            NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            return@BoxWithConstraints
        }
        val tap: (Offset, Float) -> Unit = { point, zoom ->
            touched = point.y
            val found = now.scene.action(point, NessieSpace.s12.value / maxOf(zoom, 0.01f)) { place, spot ->
                place.lines?.action(spot - place.frame.inside(place.chrome(place.frame.width)).topLeft)
            }
            if (found != null) act?.invoke(found)
        }
        if (style == NessieDiagramStyle.Fitted) {
            FittedPage(now, pictures, width, Modifier.background(ground).reaching(reach, now, width), onAction, tap)
        } else {
            val zoom = minOf(1f, width / maxOf(1f, now.scene.size.width))
            DrawingExplorer(
                now.scene.size, Modifier.background(ground), labels, ceiling = 6f, reads = true,
                onTap = { tap(it, zoom) },
            ) { view ->
                Canvas(Modifier.matchParentSize()) { drawPage(now.scene, pictures, view) }
                DrawnSpots(now.spots, view, onAction)
            }
        }
    }
}

private fun layOut(page: DrawnPage, width: Float, top: Float, ruler: DrawnTextRuler): DrawnShown {
    val scene = DrawnScene(page, width, ruler, top)
    // Words are set here once, so drawing them on the main thread is cheap.
    (scene.layers + scene.root).forEach { sheet ->
        sheet.walk { place ->
            if (place.box.runs != null) {
                place.lines = ruler.set(place.box, place.frame.inside(place.chrome(place.frame.width)).width)
            }
        }
    }
    return DrawnShown(scene, DrawnSpot.read(scene))
}

/** Brings the box that [reach] names to the top of whatever scrolls around the page. */
@Composable
private fun Modifier.reaching(reach: NessieDrawnReach?, shown: DrawnShown, width: Float): Modifier {
    val requester = remember { BringIntoViewRequester() }
    val density = LocalDensity.current.density
    val window = LocalView.current.height.toFloat()
    val now by rememberUpdatedState(shown)
    LaunchedEffect(reach) {
        val place = reach?.let { now.scene.root.find(it.name) } ?: return@LaunchedEffect
        val zoom = minOf(1f, width / maxOf(1f, now.scene.size.width))
        val top = maxOf(0f, place.frame.top * zoom * density)
        // A line is brought in by its nearer edge. One as tall as the window then moves up until its top is in place.
        requester.bringIntoView(Rect(0f, top, 1f, top + 1f))
        requester.bringIntoView(Rect(0f, top, 1f, top + window))
    }
    return bringIntoViewRequester(requester)
}

/** The page in strips, so that only the ones near the screen are drawn. */
@Composable
private fun FittedPage(
    shown: DrawnShown, pictures: Map<String, ImageBitmap>, width: Float, modifier: Modifier,
    onAction: ((String) -> Unit)?, onTap: (Offset, Float) -> Unit,
) {
    val size = shown.scene.size
    val zoom = minOf(1f, width / maxOf(1f, size.width))
    val whole = size.height * zoom
    val tap by rememberUpdatedState(onTap)
    Column(modifier) {
        repeat(maxOf(1, ceil(whole / STRIP).toInt())) { index ->
            val top = index * STRIP
            val view = WorkflowViewport(zoom, Offset((width - size.width * zoom) / 2, -top))
            var near by remember { mutableStateOf(index == 0) }
            // A page that does nothing leaves its taps to what is around it.
            val taps = if (onAction == null) Modifier else Modifier.pointerInput(view) {
                detectTapGestures { tap(view.world(it / density), zoom) }
            }
            Box(Modifier.fillMaxWidth().height(minOf(STRIP, whole - top).coerceAtLeast(1f).dp).clipToBounds()
                .onGloballyPositioned { place ->
                    val screen = place.findRootCoordinates().size.height
                    val from = place.positionInRoot().y
                    near = from < 2 * screen && from + place.size.height > -screen
                }.then(taps)) {
                if (near) {
                    Canvas(Modifier.matchParentSize()) { drawPage(shown.scene, pictures, view) }
                    DrawnSpots(shown.spots.filter { it.frame.top * zoom in top..<top + STRIP }, view, onAction)
                }
            }
        }
    }
}

private const val STRIP = 640f

private fun DrawScope.drawPage(scene: DrawnScene, pictures: Map<String, ImageBitmap>, view: WorkflowViewport) {
    val origin = view.offset * density
    val factor = view.zoom * density
    val from = view.world(Offset.Zero)
    val into = view.world(Offset(size.width, size.height) / density)
    val painter = DrawnPainter(pictures, Rect(from, into))
    withTransform({
        translate(origin.x, origin.y)
        scale(factor, factor, Offset.Zero)
        clipRect(from.x, from.y, into.x, into.y)
    }) {
        painter.draw(this, scene.root)
        scene.layers.forEach { painter.draw(this, it) }
    }
}

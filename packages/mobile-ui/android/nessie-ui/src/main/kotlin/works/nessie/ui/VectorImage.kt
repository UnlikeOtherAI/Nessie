package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

private const val LARGEST_FILE = 8 * 1024 * 1024

/**
 * A drawing read from an SVG file: shapes, paths, groups, gradients, words, cuts and references. Nothing in it runs
 * and nothing it names is fetched. Read a large file away from the main thread.
 *
 * [size] is what the file asks for, in dp, and [title] the name it gives itself, or nothing. [isComplete] is false
 * when it holds something this reader leaves out: a filter, a mask, a pattern, a linked picture.
 */
@Immutable
class NessieVectorDocument private constructor(
    val size: Size, val title: String, val isComplete: Boolean, internal val box: Rect,
    internal val items: List<VectorItem>,
    /** How the page asks to stand in a frame of another shape. */
    internal val ratio: String?,
) {
    /**
     * Draws it in a part of a picture somebody else puts together. It stands in [rect] as its own
     * `preserveAspectRatio` asks and is cut to it.
     */
    fun drawIn(scope: DrawScope, rect: Rect) = with(scope) {
        val place = VectorMatrix.fit(box, rect, ratio).toMatrix()
        withTransform({
            clipRect(rect.left, rect.top, rect.right, rect.bottom)
            transform(place)
        }) { drawVector(items) }
    }

    companion object {
        /** Null when the bytes are not an SVG drawing with a page to draw on. */
        fun read(bytes: ByteArray): NessieVectorDocument? {
            val tree = if (bytes.size > LARGEST_FILE) null else VectorTree.read(bytes)
            val root = tree?.root ?: return null
            val viewBox = VectorMatrix.box(root.attributes["viewBox"])
            fun side(key: String, whole: Float?): Float? =
                root.attributes[key]?.takeIf { !it.endsWith("%") }?.let { VectorLength.read(it) } ?: whole
            // A file that says nothing about its size gets the browser's own.
            val width = side("width", viewBox?.width) ?: 300f
            val height = side("height", viewBox?.height) ?: 150f
            if (width <= 0 || height <= 0) return null
            val page = viewBox ?: Rect(0f, 0f, width, height)
            val builder = VectorBuilder(tree)
            val items = builder.drawing(root, page)
            // One side given and the other left out keeps the shape of the page.
            val alone = viewBox != null && ("height" !in root.attributes || "width" !in root.attributes)
            val size = if (alone) {
                page.size * if ("width" in root.attributes) width / page.width else height / page.height
            } else {
                Size(width, height)
            }
            val named = root.elements.firstOrNull { it.name == "title" }?.words ?: root.attributes["aria-label"]
            val ratio = root.attributes["preserveAspectRatio"]
            return NessieVectorDocument(size, named.orEmpty().trim(), builder.isComplete, page, items, ratio)
        }
    }
}

/**
 * Shows a drawing at any size without blurring: fitted into its column, or filling its space with pan and zoom.
 *
 * [label] is read out; the file's own title stands in for an empty one. [labels] names the zoom buttons of an
 * explorable drawing. [paper] puts the drawing on white, the ground its colours were chosen for.
 */
@Composable
fun NessieVectorImage(
    document: NessieVectorDocument,
    modifier: Modifier = Modifier,
    label: String = "",
    style: NessieDiagramStyle = NessieDiagramStyle.Fitted,
    paper: Boolean = true,
    labels: NessieWorkflowLabels? = null,
    onExpand: (() -> Unit)? = null,
) {
    // The drawing's own colours are meant for a page, in dark mode too.
    val ground = if (paper) Color.White else Color.Transparent
    val spoken = label.ifEmpty { document.title }
    if (style == NessieDiagramStyle.Explorable) {
        DrawingExplorer(document.size, modifier.background(ground), labels, ceiling = 16f) { view ->
            Canvas(Modifier.matchParentSize().spokenPicture(spoken)) { drawDocument(document, view) }
        }
        return
    }
    val padding = if (paper) NessieSpace.s12.value else 0f
    val shape = RoundedCornerShape(if (paper) NessieRadius.lg else 0.dp)
    BoxWithConstraints(modifier) {
        val room = maxWidth.value
        val width = minOf(document.size.width + 2 * padding, room)
        val zoom = ((width - 2 * padding) / document.size.width).coerceIn(0f, 1f)
        val height = document.size.height * zoom + 2 * padding
        val view = WorkflowViewport(maxOf(zoom, 0.0001f), Offset(padding, padding))
        val opens = if (onExpand == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onExpand)
        Box(Modifier.clip(shape).background(ground).then(opens)) {
            Canvas(Modifier.size(width.dp, height.dp).spokenPicture(spoken)) { drawDocument(document, view) }
        }
    }
}

private fun Modifier.spokenPicture(label: String): Modifier = semantics {
    role = Role.Image
    contentDescription = label
}

private fun DrawScope.drawDocument(document: NessieVectorDocument, view: WorkflowViewport) {
    val origin = view.offset * density
    val factor = view.zoom * density
    val page = Rect(Offset.Zero, document.size)
    val place = VectorMatrix.fit(document.box, page, null).toMatrix()
    withTransform({
        translate(origin.x, origin.y)
        scale(factor, factor, Offset.Zero)
        clipRect(page.left, page.top, page.right, page.bottom)
        transform(place)
    }) { drawVector(document.items) }
}

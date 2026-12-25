package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi
import kotlin.math.max
import kotlin.math.sqrt

private const val ITEM_LIMIT = 20_000

private val silent = setOf(
    "defs", "style", "title", "desc", "metadata", "linearGradient", "radialGradient", "clipPath", "symbol", "marker",
    "mask", "pattern", "filter",
)

/** Turns the elements of a file into what is drawn. What it has no way to draw it leaves out and says so. */
internal class VectorBuilder(tree: VectorTree) {
    val named: Map<String, VectorElement> = tree.named
    val sheet = VectorSheet(tree.sheets)
    var isComplete = sheet.isComplete
        private set
    private var room = Size(100f, 100f)
    private val using = mutableSetOf<String>()
    private var count = 0

    fun incomplete() {
        isComplete = false
    }

    /** The whole drawing, in the units of [box]. */
    fun drawing(root: VectorElement, box: Rect): List<VectorItem> {
        room = box.size
        val style = VectorStyle.of(root, sheet, VectorStyle())
        return wrapped(children(root, style), style, VectorMatrix())
    }

    private fun children(element: VectorElement, style: VectorStyle) = element.elements.flatMap { items(it, style) }

    private fun items(element: VectorElement, parent: VectorStyle): List<VectorItem> {
        if (element.name in silent) return emptyList()
        if (++count > ITEM_LIMIT) {
            isComplete = false
            return emptyList()
        }
        val style = VectorStyle.of(element, sheet, parent)
        if (style["display"] == "none") return emptyList()
        val inside = when (element.name) {
            "g", "a" -> children(element, style)
            "switch" -> element.elements.firstOrNull()?.let { items(it, style) }.orEmpty()
            "svg" -> nested(element, element, style)
            "use" -> use(element, style)
            "text" -> shown(style) { words(element, style) }
            "image" -> shown(style) { picture(element) }
            else -> {
                val path = outline(element, style)
                if (path == null) isComplete = false
                val pointed = element.name in setOf("path", "line", "polyline", "polygon")
                if (path == null) emptyList() else shown(style) { shape(path, style, pointed) }
            }
        }
        return wrapped(inside, style, style["transform"]?.let(VectorMatrix::read) ?: VectorMatrix())
    }

    private fun shown(style: VectorStyle, items: () -> List<VectorItem>): List<VectorItem> =
        if (style["visibility"] in setOf("hidden", "collapse")) emptyList() else items()

    /** The items in a group of their own when the element moves, fades or cuts them. */
    private fun wrapped(items: List<VectorItem>, style: VectorStyle, transform: VectorMatrix): List<VectorItem> {
        if (items.isEmpty()) return items
        if (listOf("mask", "filter").any { (style[it] ?: "none") != "none" }) isComplete = false
        val opacity = style.number("opacity", 1f).coerceIn(0f, 1f)
        val clip = style.reference("clip-path")?.let(::clip)
        if (transform.isIdentity && opacity == 1f && clip == null) return items
        return listOf(VectorItem.Group(items, transform, opacity, clip))
    }

    // References

    private fun use(element: VectorElement, style: VectorStyle): List<VectorItem> {
        val id = element.link?.takeIf { it.startsWith("#") }?.drop(1)
        val target = id?.let(named::get)
        if (id == null || target == null) {
            isComplete = false
            return emptyList()
        }
        return following(id) {
            if (target.name == "symbol" || target.name == "svg") {
                // A symbol already stands where the reference puts it.
                nested(target, element, VectorStyle.of(target, sheet, style))
            } else {
                val place = VectorMatrix.move(length(element, "x", room.width), length(element, "y", room.height))
                val items = items(target, style)
                if (place.isIdentity) items else listOf(VectorItem.Group(items, place))
            }
        }
    }

    /** Follows a reference once: a drawing that names itself would never end. */
    private fun following(id: String, read: () -> List<VectorItem>): List<VectorItem> {
        if (!using.add(id)) {
            isComplete = false
            return emptyList()
        }
        return read().also { using.remove(id) }
    }

    /** A page inside the page: its own units, cut at its own edge. */
    private fun nested(element: VectorElement, place: VectorElement, style: VectorStyle): List<VectorItem> {
        val outer = room
        val left = length(place, "x", outer.width)
        val top = length(place, "y", outer.height)
        val width = length(place, "width", outer.width, length(element, "width", outer.width, outer.width))
        val height = length(place, "height", outer.height, length(element, "height", outer.height, outer.height))
        if (width <= 0 || height <= 0) return emptyList()
        val frame = Rect(left, top, left + width, top + height)
        val box = VectorMatrix.box(element.attributes["viewBox"]) ?: Rect(0f, 0f, width, height)
        room = box.size
        val items = children(element, style)
        room = outer
        val inside = VectorItem.Group(items, VectorMatrix.fit(box, frame, element.attributes["preserveAspectRatio"]))
        val edge = VectorClip(listOf(VectorClip.Hole(VectorPath.rounded(frame, 0f, 0f), VectorMatrix(), false)))
        return listOf(VectorItem.Group(listOf(inside), clip = edge))
    }

    private fun clip(id: String): VectorClip? {
        val element = named[id]?.takeIf { it.name == "clipPath" }
        if (element == null) {
            isComplete = false
            return null
        }
        val style = VectorStyle.of(element, sheet, VectorStyle())
        if (style["clip-path"] != null) isComplete = false
        val whole = style["transform"]?.let(VectorMatrix::read) ?: VectorMatrix()
        val holes = element.elements.mapNotNull { child ->
            val target = if (child.name == "use") child.link?.drop(1)?.let(named::get) else null
            val place = if (target == null) whole else {
                whole * VectorMatrix.read(child.attributes["transform"].orEmpty()) *
                    VectorMatrix.move(child.number("x"), child.number("y"))
            }
            val shape = target ?: child
            val look = VectorStyle.of(shape, sheet, style)
            val path = outline(shape, look)
            if (path == null) {
                isComplete = false
                null
            } else {
                val own = look["transform"]?.let(VectorMatrix::read) ?: VectorMatrix()
                VectorClip.Hole(path, place * own, look["clip-rule"] == "evenodd")
            }
        }
        return VectorClip(holes, element.attributes["clipPathUnits"] == "objectBoundingBox")
    }

    // Shapes

    private fun length(element: VectorElement, key: String, whole: Float, fallback: Float = 0f): Float =
        element.attributes[key]?.let { VectorLength.read(it, whole) } ?: fallback

    private fun outline(element: VectorElement, style: VectorStyle): VectorPath? {
        fun across(key: String, fallback: Float = 0f) = length(element, key, room.width, fallback)
        fun down(key: String, fallback: Float = 0f) = length(element, key, room.height, fallback)
        return when (element.name) {
            "path" -> VectorPath.read(element.attributes["d"].orEmpty())
            "rect" -> {
                val radius = across("rx", down("ry"))
                val left = across("x")
                val top = down("y")
                val rect = Rect(left, top, left + max(0f, across("width")), top + max(0f, down("height")))
                VectorPath.rounded(rect, radius, down("ry", radius))
            }
            "circle", "ellipse" -> {
                val radius = length(element, "r", room.diagonal())
                val wide = max(0f, if (element.name == "circle") radius else across("rx"))
                val tall = max(0f, if (element.name == "circle") radius else down("ry"))
                val middle = Offset(across("cx"), down("cy"))
                val rect = Rect(middle.x - wide, middle.y - tall, middle.x + wide, middle.y + tall)
                VectorPath.rounded(rect, wide, tall)
            }
            "line" -> VectorPath.polygon(
                listOf(Offset(across("x1"), down("y1")), Offset(across("x2"), down("y2"))), closed = false,
            )
            "polyline", "polygon" -> VectorPath.polygon(
                VectorLength.list(element.attributes["points"].orEmpty()).chunked(2).filter { it.size == 2 }
                    .map { Offset(it[0], it[1]) },
                closed = element.name == "polygon",
            )
            else -> null
        }
    }

    private fun shape(path: VectorPath, style: VectorStyle, pointed: Boolean): List<VectorItem> {
        val width = max(0f, style.number("stroke-width", 1f, room.width))
        val dash = VectorLength.list(style["stroke-dasharray"].orEmpty())
        val line = VectorLine(
            width, style["stroke-linecap"] ?: "butt", style["stroke-linejoin"] ?: "miter",
            max(1f, style.number("stroke-miterlimit", 4f)),
            when {
                dash.any { it < 0 } || dash.none { it > 0 } -> emptyList()
                dash.size % 2 == 0 -> dash
                else -> dash + dash
            },
            style.number("stroke-dashoffset", 0f),
        )
        val shape = VectorItem.Shape(
            path, paint(style, "fill", "black"), style["fill-rule"] == "evenodd",
            if (width > 0) paint(style, "stroke", "none") else VectorPaint.None, line,
        )
        return listOf(shape) + if (pointed) markers(path, style, width) else emptyList()
    }

    private fun paint(style: VectorStyle, key: String, otherwise: String): VectorPaint {
        val words = style[key] ?: otherwise
        val opacity = style.number("$key-opacity", 1f)
        if (words == "none") return VectorPaint.None
        if (!words.startsWith("url(")) {
            return style.color(words)?.let { VectorPaint.Plain(it.faded(opacity)) } ?: VectorPaint.None
        }
        val gradient = VectorStyle.referenceIn(words)?.let(named::get)?.let { VectorParts(this, room).gradient(it) }
        if (gradient != null) {
            return if (gradient.stops.isEmpty()) VectorPaint.None else VectorPaint.Gradient(gradient.faded(opacity))
        }
        isComplete = false
        // What to paint with when the reference leads nowhere may follow it.
        return style.color(words.substringAfter(')', ""))?.let { VectorPaint.Plain(it.faded(opacity)) }
            ?: VectorPaint.None
    }

    /** The arrow heads and dots at the ends of a line. */
    private fun markers(path: VectorPath, style: VectorStyle, width: Float): List<VectorItem> {
        if (style.reference("marker-mid")?.let(named::get) != null) isComplete = false
        val (start, end) = path.ends() ?: return emptyList()
        return marker("marker-start", start, style, width) + marker("marker-end", end, style, width)
    }

    private fun marker(key: String, end: VectorEnd, style: VectorStyle, width: Float): List<VectorItem> {
        val id = style.reference(key) ?: return emptyList()
        val element = named[id]?.takeIf { it.name == "marker" } ?: return emptyList()
        return following(id) {
            val frame = Rect(0f, 0f, element.number("markerWidth", 3f), element.number("markerHeight", 3f))
            val box = VectorMatrix.box(element.attributes["viewBox"]) ?: frame
            val fit = VectorMatrix.fit(box, frame, element.attributes["preserveAspectRatio"])
            val anchor = fit.place(Offset(element.number("refX"), element.number("refY")))
            val scale = if (element.attributes["markerUnits"] == "userSpaceOnUse") 1f else width
            val orient = element.attributes["orient"] ?: "0"
            val angle = when {
                orient == "auto-start-reverse" && key == "marker-start" -> end.angle + 180
                orient.startsWith("auto") -> end.angle
                else -> VectorLength.read(orient.removeSuffix("deg")) ?: 0f
            }
            val place = VectorMatrix.move(end.at.x, end.at.y) * VectorMatrix.turn(angle) *
                VectorMatrix.scale(scale) * VectorMatrix.move(-anchor.x, -anchor.y)
            listOf(VectorItem.Group(children(element, VectorStyle.of(element, sheet, VectorStyle())), place * fit))
        }
    }

    /** A picture that travels inside the file. One that lives elsewhere is not fetched. */
    @OptIn(ExperimentalEncodingApi::class)
    private fun picture(element: VectorElement): List<VectorItem> {
        val left = length(element, "x", room.width)
        val top = length(element, "y", room.height)
        val rect = Rect(
            left, top, left + length(element, "width", room.width), top + length(element, "height", room.height),
        )
        val link = element.link.orEmpty()
        val inside = link.startsWith("data:image/") && !link.startsWith("data:image/svg") &&
            link.substringBefore(',').endsWith(";base64") && rect.width > 0 && rect.height > 0
        val bytes = try {
            if (inside) Base64.Mime.decode(link.substringAfter(',')) else null
        } catch (_: IllegalArgumentException) {
            null
        }
        if (bytes == null) isComplete = false
        return listOfNotNull(bytes?.let { VectorItem.Picture(it, rect) })
    }

    private fun words(element: VectorElement, style: VectorStyle): List<VectorItem> {
        val runs = VectorParts(this, room).words(element, style)
        return if (runs.isEmpty()) emptyList() else listOf(VectorItem.Words(runs))
    }
}

/** What a percentage of a length in no direction is a part of. */
internal fun Size.diagonal(): Float = sqrt((width * width + height * height) / 2)

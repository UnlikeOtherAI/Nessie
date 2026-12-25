package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color

/** Reads the gradients and the words of a drawing. One of these reads one `<text>`. */
internal class VectorParts(private val builder: VectorBuilder, private val room: Size) {
    private class Place(val across: Float? = null, val down: Float? = null, val shift: Offset = Offset.Zero)

    private val runs = mutableListOf<VectorRun>()
    private var place: Place? = null

    fun gradient(element: VectorElement): VectorGradient? {
        if (element.name != "linearGradient" && element.name != "radialGradient") return null
        // What one gradient does not say, the one it refers to does.
        val chain = generateSequence(element) { it.link?.drop(1)?.let(builder.named::get) }.take(8).toList()
        val said = chain.asReversed().fold(emptyMap<String, String>()) { all, one -> all + one.attributes }
        val source = chain.firstOrNull { one -> one.elements.any { it.name == "stop" } } ?: element
        if ((said["spreadMethod"] ?: "pad") != "pad") builder.incomplete()
        val boxed = said["gradientUnits"] != "userSpaceOnUse"
        fun number(key: String, whole: Float, fallback: Float): Float =
            said[key]?.let { VectorLength.read(it, if (boxed) 1f else whole) } ?: (fallback * if (boxed) 1f else whole)
        val radial = element.name == "radialGradient"
        val middle = Offset(number("cx", room.width, 0.5f), number("cy", room.height, 0.5f))
        return VectorGradient(
            stops(source), radial,
            from = if (radial) {
                Offset(
                    if ("fx" in said) number("fx", room.width, 0.5f) else middle.x,
                    if ("fy" in said) number("fy", room.height, 0.5f) else middle.y,
                )
            } else {
                Offset(number("x1", room.width, 0f), number("y1", room.height, 0f))
            },
            into = if (radial) middle else Offset(number("x2", room.width, 1f), number("y2", room.height, 0f)),
            radius = if (radial) maxOf(0f, number("r", room.diagonal(), 0.5f)) else 0f,
            boxed = boxed, transform = VectorMatrix.read(said["gradientTransform"].orEmpty()),
        )
    }

    private fun stops(element: VectorElement): List<VectorGradient.Stop> {
        var last = 0f
        return element.elements.filter { it.name == "stop" }.map { stop ->
            val style = VectorStyle.of(stop, builder.sheet, VectorStyle())
            val offset = stop.attributes["offset"]?.let { VectorLength.read(it) } ?: 0f
            last = maxOf(last, offset.coerceIn(0f, 1f))
            val color = style["stop-color"]?.let(style::color) ?: Color.Black
            VectorGradient.Stop(last, color.faded(style.number("stop-opacity", 1f)))
        }
    }

    /** The words of a `<text>` and the `<tspan>`s in it. */
    fun words(element: VectorElement, style: VectorStyle): List<VectorRun> {
        place = Place(0f, 0f)
        read(element, style)
        return runs
    }

    private fun read(element: VectorElement, style: VectorStyle) {
        val before = place ?: Place()
        fun first(key: String, whole: Float): Float? {
            val parts = element.attributes[key].orEmpty().split(',', ' ', '\n', '\t').filter { it.isNotEmpty() }
            // One place for every letter is more than a line of text can say.
            if (parts.size > 1) builder.incomplete()
            return parts.firstOrNull()?.let { VectorLength.read(it, whole, style.fontSize) }
        }
        place = Place(
            first("x", room.width) ?: before.across, first("y", room.height) ?: before.down,
            before.shift + Offset(first("dx", room.width) ?: 0f, first("dy", room.height) ?: 0f),
        )
        if ("rotate" in element.attributes || "textLength" in element.attributes) builder.incomplete()
        element.children.forEach { child ->
            when (child) {
                is VectorElement.Child.Words -> add(child.words, style, element.attributes["xml:space"] == "preserve")
                is VectorElement.Child.Element -> {
                    val inner = child.element
                    if (inner.name == "tspan" || inner.name == "a") {
                        val look = VectorStyle.of(inner, builder.sheet, style)
                        if (look["display"] != "none") read(inner, look)
                    } else if (inner.name != "title" && inner.name != "desc") {
                        builder.incomplete()
                    }
                }
            }
        }
    }

    private fun add(text: String, style: VectorStyle, keep: Boolean) {
        val last = runs.lastOrNull()
        var line = text
        if (!keep) {
            line = text.trim().replace(spaces, " ")
            val follows = last != null && place?.across == null && !last.text.endsWith(" ")
            if (follows && text.firstOrNull()?.isWhitespace() == true) line = " $line"
            if (line.isNotBlank() && text.last().isWhitespace()) line += " "
        }
        if (line.isEmpty() || line == " " && last == null) return
        val fill = style["fill"]
        if (fill?.startsWith("url(") == true) builder.incomplete()
        val color = when {
            fill == null -> Color.Black
            fill == "none" -> Color.Transparent
            else -> style.color(fill) ?: Color.Black
        }
        val at = place ?: Place()
        place = null
        runs += VectorRun(
            line, at.across, at.down, at.shift, style.fontSize, weight(style["font-weight"]),
            style["font-style"] in setOf("italic", "oblique"), face(style["font-family"].orEmpty().lowercase()),
            when (style["text-anchor"]) {
                "middle" -> VectorAnchor.Middle
                "end" -> VectorAnchor.End
                else -> VectorAnchor.Start
            },
            drop(style["dominant-baseline"] ?: style["alignment-baseline"]), style.number("letter-spacing", 0f),
            color.faded(style.number("fill-opacity", 1f)),
        )
    }

    private fun weight(words: String?): Int = when (words) {
        null, "normal" -> 400
        "bold", "bolder" -> 700
        "lighter" -> 300
        else -> words.toIntOrNull()?.coerceIn(1, 1000) ?: 400
    }

    private fun face(family: String): VectorFace = when {
        listOf("mono", "courier", "consolas").any { it in family } -> VectorFace.Mono
        "serif" in family && "sans" !in family || "georgia" in family || "times" in family -> VectorFace.Serif
        else -> VectorFace.Plain
    }

    /** How far below its place a line of words hangs, in letter sizes. */
    private fun drop(words: String?): Float = when (words) {
        "middle", "central" -> 0.35f
        "hanging", "text-before-edge", "before-edge", "text-top" -> 0.8f
        "text-after-edge", "after-edge", "ideographic", "text-bottom" -> -0.2f
        else -> 0f
    }

    private companion object {
        val spaces = Regex("""\s+""")
    }
}

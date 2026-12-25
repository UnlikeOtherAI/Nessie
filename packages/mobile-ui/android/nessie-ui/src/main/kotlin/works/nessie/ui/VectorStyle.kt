package works.nessie.ui

import androidx.compose.ui.graphics.Color

/**
 * The rules of a drawing's own `<style>`: by element, class or id, alone or together. A rule for anything more
 * particular (a child, a state, a media query) is left out, and [isComplete] is then false.
 */
internal class VectorSheet(sheets: List<String>) {
    class Rule(
        val element: String, val identifier: String, val classes: List<String>, val declarations: Map<String, String>,
    ) {
        val weight = (if (identifier.isEmpty()) 0 else 100) + classes.size * 10 + if (element.isEmpty()) 0 else 1

        fun matches(target: VectorElement, named: Set<String>): Boolean =
            (element.isEmpty() || element == target.name) &&
                (identifier.isEmpty() || identifier == target.attributes["id"]) && named.containsAll(classes)
    }

    var isComplete = true
        private set

    // Later and more particular rules win. The sort keeps the order of equals.
    val rules: List<Rule> = sheets.flatMap(::read).sortedBy { it.weight }

    private fun read(sheet: String): List<Rule> = buildList {
        var rest = sheet.replace(comment, "")
        while ('{' in rest) {
            val open = rest.indexOf('{')
            val selectors = rest.substring(0, open)
            val end = end(rest, open) ?: return@buildList
            if ('@' in selectors) {
                if ("@font-face" !in selectors) isComplete = false
            } else {
                val declarations = declarations(rest.substring(open + 1, end))
                selectors.split(',').forEach { selector -> rule(selector.trim(), declarations)?.let(::add) }
            }
            rest = rest.substring(end + 1)
        }
    }

    private fun end(text: String, open: Int): Int? {
        var depth = 0
        for (index in open until text.length) {
            if (text[index] == '{') depth++
            if (text[index] == '}') depth--
            if (depth == 0) return index
        }
        return null
    }

    private fun rule(selector: String, declarations: Map<String, String>): Rule? {
        if (selector.isEmpty() || selector.any { it.isWhitespace() || it in ">+~:[" }) {
            isComplete = false
            return null
        }
        val element = selector.takeWhile { it != '.' && it != '#' }
        val parts = part.findAll(selector.drop(element.length)).map { it.value }.toList()
        return Rule(
            if (element == "*") "" else element, parts.lastOrNull { it.startsWith("#") }?.drop(1).orEmpty(),
            parts.filter { it.startsWith(".") }.map { it.drop(1) }, declarations,
        )
    }

    companion object {
        private val comment = Regex("""/\*.*?(\*/|$)""", RegexOption.DOT_MATCHES_ALL)
        private val part = Regex("[.#][^.#]*")

        fun declarations(text: String): Map<String, String> = text.split(';').filter { ':' in it }.associate {
            it.substringBefore(':').trim().lowercase() to it.substringAfter(':').replace("!important", "").trim()
        }
    }
}

/** What an element says about how it looks, with what it takes from the elements around it. */
internal class VectorStyle private constructor(private val values: Map<String, String>, val fontSize: Float) {
    constructor() : this(emptyMap(), 16f)

    operator fun get(key: String): String? = values[key]

    fun number(key: String, fallback: Float, whole: Float = 1f): Float =
        values[key]?.let { VectorLength.read(it, whole, fontSize) } ?: fallback

    /** The id inside `url(#id)`. */
    fun reference(key: String): String? = values[key]?.let(::referenceIn)

    fun color(words: String): Color? {
        if (!words.trim().equals("currentColor", ignoreCase = true)) return VectorColors.read(words)
        val own = values["color"]?.takeIf { !it.equals("currentColor", ignoreCase = true) }
        return own?.let(VectorColors::read) ?: Color.Black
    }

    companion object {
        private val handedDown = setOf(
            "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap",
            "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "color", "font-size",
            "font-family", "font-weight", "font-style", "text-anchor", "visibility", "clip-rule", "marker-start",
            "marker-end", "marker-mid", "letter-spacing",
        )
        private val own = setOf(
            "opacity", "display", "clip-path", "mask", "filter", "stop-color", "stop-opacity", "dominant-baseline",
            "alignment-baseline", "transform",
        )

        fun of(element: VectorElement, sheet: VectorSheet, parent: VectorStyle): VectorStyle {
            val said = element.attributes.filterKeys { it in handedDown || it in own }.toMutableMap()
            val classes = element.attributes["class"].orEmpty().split(' ', '\n', '\t').toSet() - ""
            sheet.rules.filter { it.matches(element, classes) }.forEach { said += it.declarations }
            element.attributes["style"]?.let { said += VectorSheet.declarations(it) }
            val size = said["font-size"]?.let { VectorLength.read(it, parent.fontSize, parent.fontSize) }
            return VectorStyle(
                parent.values.filterKeys { it in handedDown } + said.filterValues { it != "inherit" },
                size ?: parent.fontSize,
            )
        }

        fun referenceIn(words: String): String? {
            if (!words.startsWith("url(") || ')' !in words) return null
            val inside = words.substring(4, words.indexOf(')')).trim('"', '\'', ' ')
            return if (inside.startsWith("#")) inside.drop(1) else null
        }
    }
}

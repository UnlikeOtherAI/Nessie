package works.nessie.chat

/**
 * Says whether a parsed document holds only what the writer here writes back. Anything else, such as an
 * alignment, a colour, an element with no block or an attribute the model drops, would be lost by a save, so the
 * document opens read-only. The rules match the Swift reader.
 */
internal object DocsHTMLFidelity {
    private val bare = setOf(
        "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "hr", "br", "tbody", "thead", "tfoot", "tr",
        "colgroup", "label",
    )
    private val styles = setOf("strong", "b", "em", "i", "s", "strike", "del", "u")
    /** Containers where loose words have no place. */
    private val structural = setOf("ul", "ol", "table", "tbody", "thead", "tfoot", "tr", "colgroup")
    private val textProperties = setOf("font-weight", "font-style", "text-decoration", "text-decoration-line")
    private val sizeProperties = setOf("width", "min-width")

    fun keeps(root: DocsElement): Boolean = !root.dropped && walk(root)

    private fun walk(element: DocsElement): Boolean = element.children.all { node ->
        when (node) {
            is DocsHTMLNode.Text -> element.name !in structural || node.value.isBlank()
            is DocsElement -> allowed(node, element) && walk(node)
        }
    }

    private fun DocsElement.only(vararg keys: String) = attributes.keys.all { it in keys }

    /** Whether every declaration of a `style` attribute is one the reader turns into something it writes. */
    private fun styled(element: DocsElement, properties: Set<String>): Boolean {
        val source = element.attribute("style") ?: return true
        return source.lowercase().split(';').all { declaration ->
            val property = declaration.substringBefore(':').trim()
            property.isEmpty() || property in properties
        }
    }

    private fun textStyle(element: DocsElement) = element.only("style") && styled(element, textProperties)

    private fun allowed(element: DocsElement, parent: DocsElement): Boolean {
        val name = element.name
        if (name in bare) return element.attributes.isEmpty()
        if (name in styles) return textStyle(element)
        return when (name) {
            "code" -> {
                val language = element.attribute("class") ?: "language-"
                element.only("class") && language.startsWith("language-") && ' ' !in language &&
                    (parent.name == "pre" || element.attributes.isEmpty())
            }
            "ul" -> element.only("data-type") && (element.attribute("data-type") ?: "taskList") == "taskList"
            "ol" -> element.only("start")
            "li" -> element.only("data-type", "data-checked") &&
                (element.attribute("data-type") ?: "taskItem") == "taskItem"
            "a" -> link(element)
            "span" -> if (element.attribute("data-type") == "mention") {
                element.only("data-type", "data-id", "data-label")
            } else {
                textStyle(element)
            }
            "div" -> division(element)
            "input" -> parent.name == "label" && element.attribute("type") == "checkbox" &&
                element.only("type", "checked")
            "table", "col" -> element.only("style") && styled(element, sizeProperties)
            "td", "th" -> element.only("colspan", "rowspan", "colwidth")
            "img" -> element.only("src", "alt", "title", "class") &&
                (element.attribute("class") ?: "max-w-full h-auto") == "max-w-full h-auto"
            else -> false
        }
    }

    private fun link(element: DocsElement): Boolean {
        val href = element.attribute("href")
        if (href != null) return element.only("href", "target", "rel") && DocsHTMLReader.isAllowedLink(href)
        val classes = element.classes.all { it == "kb-wikilink" || it == "kb-wikilink-unresolved" }
        val named = element.attribute("data-kb-page-id") != null ||
            element.attribute("data-kb-unresolved-title") != null
        return named && classes && element.only("data-kb-page-id", "data-kb-unresolved-title", "class")
    }

    /** A plain `div` is only a container, which the web editor reads the same way. */
    private fun division(element: DocsElement): Boolean {
        if (element.attribute("data-dashboard-embed-id") != null) {
            return element.only("data-dashboard-embed-id") && element.text.isBlank()
        }
        if (element.attribute("class") == "tableWrapper") return element.only("class")
        return element.attributes.isEmpty()
    }
}

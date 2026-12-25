package works.nessie.chat

sealed interface DocsHTMLNode {
    val text: String

    data class Text(val value: String) : DocsHTMLNode {
        override val text: String get() = value
    }
}

/** An element of a stored document while it is read. Attribute names are lower case. */
class DocsElement(val name: String, val attributes: Map<String, String> = emptyMap()) : DocsHTMLNode {
    val children = mutableListOf<DocsHTMLNode>()
    /** Set on the root when the reader left content out, as a browser does. */
    var dropped = false

    fun attribute(key: String): String? = attributes[key]

    /** Everything written inside the element, as `textContent` reads it. */
    override val text: String get() = children.joinToString("") { it.text }

    val elements: List<DocsElement> get() = children.filterIsInstance<DocsElement>()

    val classes: List<String> get() = (attributes["class"] ?: "").split(' ').filter { it.isNotEmpty() }

    /** The `language-` class of the first element inside, which is where a code block keeps its language. */
    val innerLanguage: String? get() = elements.firstNotNullOfOrNull { child ->
        child.classes.firstOrNull { it.startsWith("language-") }?.removePrefix("language-")
    }
}

/** Characters written as entities in a document. The table matches the one in the Swift reader. */
internal object DocsEntities {
    const val nbsp = "\u00A0"

    private val table = mapOf(
        "nbsp" to "\u00A0", "iexcl" to "\u00A1", "cent" to "\u00A2", "pound" to "\u00A3", "curren" to "\u00A4",
        "yen" to "\u00A5", "brvbar" to "\u00A6", "sect" to "\u00A7", "uml" to "\u00A8", "copy" to "\u00A9",
        "ordf" to "\u00AA", "laquo" to "\u00AB", "not" to "\u00AC", "shy" to "\u00AD", "reg" to "\u00AE",
        "macr" to "\u00AF", "deg" to "\u00B0", "plusmn" to "\u00B1", "sup2" to "\u00B2", "sup3" to "\u00B3",
        "acute" to "\u00B4", "micro" to "\u00B5", "para" to "\u00B6", "middot" to "\u00B7", "cedil" to "\u00B8",
        "sup1" to "\u00B9", "ordm" to "\u00BA", "raquo" to "\u00BB", "frac14" to "\u00BC", "frac12" to "\u00BD",
        "frac34" to "\u00BE", "iquest" to "\u00BF", "times" to "\u00D7", "divide" to "\u00F7", "szlig" to "\u00DF",
        "agrave" to "\u00E0", "aacute" to "\u00E1", "acirc" to "\u00E2", "atilde" to "\u00E3", "auml" to "\u00E4",
        "aring" to "\u00E5", "aelig" to "\u00E6", "ccedil" to "\u00E7", "egrave" to "\u00E8", "eacute" to "\u00E9",
        "ecirc" to "\u00EA", "euml" to "\u00EB", "igrave" to "\u00EC", "iacute" to "\u00ED", "icirc" to "\u00EE",
        "iuml" to "\u00EF", "eth" to "\u00F0", "ntilde" to "\u00F1", "ograve" to "\u00F2", "oacute" to "\u00F3",
        "ocirc" to "\u00F4", "otilde" to "\u00F5", "ouml" to "\u00F6", "oslash" to "\u00F8", "ugrave" to "\u00F9",
        "uacute" to "\u00FA", "ucirc" to "\u00FB", "uuml" to "\u00FC", "yacute" to "\u00FD", "thorn" to "\u00FE",
        "yuml" to "\u00FF", "Agrave" to "\u00C0", "Aacute" to "\u00C1", "Acirc" to "\u00C2", "Atilde" to "\u00C3",
        "Auml" to "\u00C4", "Aring" to "\u00C5", "AElig" to "\u00C6", "Ccedil" to "\u00C7", "Egrave" to "\u00C8",
        "Eacute" to "\u00C9", "Ecirc" to "\u00CA", "Euml" to "\u00CB", "Igrave" to "\u00CC", "Iacute" to "\u00CD",
        "Icirc" to "\u00CE", "Iuml" to "\u00CF", "ETH" to "\u00D0", "Ntilde" to "\u00D1", "Ograve" to "\u00D2",
        "Oacute" to "\u00D3", "Ocirc" to "\u00D4", "Otilde" to "\u00D5", "Ouml" to "\u00D6", "Oslash" to "\u00D8",
        "Ugrave" to "\u00D9", "Uacute" to "\u00DA", "Ucirc" to "\u00DB", "Uuml" to "\u00DC", "Yacute" to "\u00DD",
        "THORN" to "\u00DE", "OElig" to "\u0152", "oelig" to "\u0153", "Scaron" to "\u0160", "scaron" to "\u0161",
        "Yuml" to "\u0178", "fnof" to "\u0192", "circ" to "\u02C6", "tilde" to "\u02DC", "ccaron" to "\u010D",
        "Ccaron" to "\u010C", "dcaron" to "\u010F", "Dcaron" to "\u010E", "ecaron" to "\u011B", "Ecaron" to "\u011A",
        "ncaron" to "\u0148", "Ncaron" to "\u0147", "rcaron" to "\u0159", "Rcaron" to "\u0158", "tcaron" to "\u0165",
        "Tcaron" to "\u0164", "uring" to "\u016F", "Uring" to "\u016E", "zcaron" to "\u017E", "Zcaron" to "\u017D",
        "lstrok" to "\u0142", "Lstrok" to "\u0141", "eogon" to "\u0119", "Eogon" to "\u0118", "aogon" to "\u0105",
        "Aogon" to "\u0104", "sacute" to "\u015B", "Sacute" to "\u015A", "nacute" to "\u0144", "Nacute" to "\u0143",
        "zdot" to "\u017C", "Zdot" to "\u017B", "quot" to "\"", "apos" to "'", "amp" to "&", "lt" to "<",
        "gt" to ">", "ensp" to "\u2002", "emsp" to "\u2003", "thinsp" to "\u2009", "zwnj" to "\u200C",
        "zwj" to "\u200D", "ndash" to "\u2013", "mdash" to "\u2014", "lsquo" to "\u2018", "rsquo" to "\u2019",
        "sbquo" to "\u201A", "ldquo" to "\u201C", "rdquo" to "\u201D", "bdquo" to "\u201E", "dagger" to "\u2020",
        "Dagger" to "\u2021", "bull" to "\u2022", "hellip" to "\u2026", "permil" to "\u2030", "prime" to "\u2032",
        "Prime" to "\u2033", "lsaquo" to "\u2039", "rsaquo" to "\u203A", "oline" to "\u203E", "frasl" to "\u2044",
        "euro" to "\u20AC", "trade" to "\u2122", "check" to "\u2713", "star" to "\u2605", "spades" to "\u2660",
        "clubs" to "\u2663", "hearts" to "\u2665", "diams" to "\u2666", "alpha" to "\u03B1", "beta" to "\u03B2",
        "gamma" to "\u03B3", "delta" to "\u03B4", "pi" to "\u03C0", "sigma" to "\u03C3", "omega" to "\u03C9",
        "Delta" to "\u0394", "Sigma" to "\u03A3", "Omega" to "\u03A9", "larr" to "\u2190", "uarr" to "\u2191",
        "rarr" to "\u2192", "darr" to "\u2193", "harr" to "\u2194", "infin" to "\u221E", "ne" to "\u2260",
        "le" to "\u2264", "ge" to "\u2265", "minus" to "\u2212", "radic" to "\u221A", "sum" to "\u2211",
        "prod" to "\u220F", "int" to "\u222B", "asymp" to "\u2248", "equiv" to "\u2261", "perp" to "\u22A5",
        "sdot" to "\u22C5",
    )
    private val entity = Regex("&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);")

    /** Replaces the entities a document may hold. Anything that is not one stays as written. */
    fun decode(text: String): String {
        if ('&' !in text || ';' !in text) return text
        return entity.replace(text) { match ->
            val name = match.groupValues[1]
            if (name.length <= 32) named(name) ?: match.value else match.value
        }
    }

    private fun named(name: String): String? = when {
        name.startsWith("#x") || name.startsWith("#X") -> number(name.substring(2), 16)
        name.startsWith("#") -> number(name.substring(1), 10)
        else -> table[name]
    }

    private fun number(digits: String, radix: Int): String? {
        if (digits.isEmpty() || digits.length > 8) return null
        val value = digits.toLongOrNull(radix) ?: return null
        if (value !in 0L..0x10FFFFL || value in 0xD800L..0xDFFFL) return null
        return String(Character.toChars(value.toInt()))
    }
}

private sealed interface DocsToken {
    data class Text(val value: String) : DocsToken
    data class Start(val element: DocsElement, val empty: Boolean) : DocsToken
    data class End(val name: String) : DocsToken
}

private fun Char.isNameStart(): Boolean = this in 'a'..'z' || this in 'A'..'Z'

private fun Char.isName(): Boolean = isNameStart() || this in '0'..'9' || this in "-_:."

private fun Char.isHtmlSpace(): Boolean =
    this == ' ' || this == '\t' || this == '\n' || this == '\r' || this == '\u000C'

/** Reads the source one token at a time: text, a start tag with its attributes, or an end tag. */
private class DocsCursor(private val source: String) {
    private var position = 0

    private fun peek(offset: Int = 0): Char? =
        if (position + offset < source.length) source[position + offset] else null

    /** Whether the ASCII `text` starts at the cursor, in either case. */
    private fun matches(text: String): Boolean = source.startsWith(text, position, ignoreCase = true)

    private inline fun read(keeping: (Char) -> Boolean): String {
        val start = position
        while (position < source.length && keeping(source[position])) position++
        return source.substring(start, position)
    }

    private fun words(raw: String): String =
        DocsEntities.decode(raw.replace("\r\n", "\n").replace('\r', '\n'))

    /** The untouched source up to the end tag of a `script` or `style` element. */
    fun rawText(name: String): String {
        val start = position
        while (position < source.length) {
            if (source[position] == '<' && matches("</$name")) break
            position++
        }
        return source.substring(start, position).replace("\r\n", "\n").replace('\r', '\n')
    }

    private fun skipDeclaration() {
        val comment = matches("<!--")
        position += if (comment) 4 else 2
        while (position < source.length) {
            if (comment && matches("-->")) {
                position += 3
                return
            }
            if (!comment && source[position] == '>') {
                position++
                return
            }
            position++
        }
    }

    private fun skipSpace() {
        while (source.getOrNull(position)?.isHtmlSpace() == true) position++
    }

    private fun readName() = read { it.isName() }.lowercase()

    private fun readValue(): String {
        val quote = peek() ?: return ""
        if (quote != '"' && quote != '\'') return words(read { !it.isHtmlSpace() && it != '>' })
        position++
        val raw = read { it != quote }
        if (peek() == quote) position++
        return words(raw)
    }

    private fun readEnd(): String? {
        position += 2
        skipSpace()
        val name = readName()
        while (peek() != null && peek() != '>') position++
        if (peek() == '>') position++
        return name.ifEmpty { null }
    }

    private fun readStart(): Pair<DocsElement, Boolean> {
        position++
        val name = readName()
        val attributes = mutableMapOf<String, String>()
        while (true) {
            val next = peek() ?: break
            if (next == '>') {
                position++
                return DocsElement(name, attributes) to false
            }
            if (next == '/') {
                position++
                if (peek() == '>') {
                    position++
                    return DocsElement(name, attributes) to true
                }
                continue
            }
            val key = readName()
            if (key.isEmpty() && peek() != '=') {
                position++
                continue
            }
            skipSpace()
            var value = ""
            if (peek() == '=') {
                position++
                skipSpace()
                value = readValue()
            }
            if (key.isNotEmpty() && key !in attributes) attributes[key] = value
            skipSpace()
        }
        return DocsElement(name, attributes) to true
    }

    fun token(): DocsToken? {
        while (position < source.length) {
            if (source[position] != '<') return DocsToken.Text(words(read { it != '<' }))
            when (val next = peek(1)) {
                '!' -> skipDeclaration()
                '/' -> readEnd()?.let { return DocsToken.End(it) }
                null -> return DocsToken.Text("<")
                else -> {
                    if (!next.isNameStart()) {
                        position++
                        return DocsToken.Text("<")
                    }
                    val (element, empty) = readStart()
                    return DocsToken.Start(element, empty)
                }
            }
        }
        return null
    }
}

/** Reads a stored document into elements the way a browser would, closing what a writer left open. */
internal object DocsHTMLTree {
    private val voidElements = setOf(
        "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
    )
    private val rawText = setOf("script", "style")
    /** Parts of a table that a browser drops when they stand outside one. */
    private val tableParts = setOf(
        "caption", "col", "colgroup", "frame", "head", "tbody", "td", "tfoot", "th", "thead", "tr",
    )
    private val buttonScope = setOf(
        "applet", "body", "button", "caption", "html", "marquee", "object", "table", "td", "template", "th",
    )
    private val closesParagraph = setOf(
        "address", "article", "aside", "blockquote", "center", "dd", "details", "dialog", "dir", "div", "dl", "dt",
        "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
        "hgroup", "li", "main", "menu", "nav", "ol", "p", "pre", "section", "summary", "table", "ul", "xmp",
    )

    fun parse(html: String): DocsElement {
        val cursor = DocsCursor(html)
        val root = DocsElement("#root")
        val stack = mutableListOf(root)
        while (true) {
            when (val token = cursor.token() ?: break) {
                is DocsToken.Text -> stack.last().children += DocsHTMLNode.Text(token.value)
                is DocsToken.End -> close(token.name, stack)
                is DocsToken.Start -> admit(token.element, token.empty, cursor, stack)
            }
        }
        return root
    }

    /** Closes the element the end tag names, and everything opened inside it. A stray end tag closes nothing. */
    private fun close(name: String, stack: MutableList<DocsElement>) {
        if (name == "body" || name == "html") return
        val index = stack.indexOfLast { it.name == name }
        if (index > 0) stack.subList(index, stack.size).clear()
    }

    /** Ends an element a browser ends by itself: a new list item ends the open one, a block ends a paragraph. */
    private fun implyEnd(targets: Set<String>, boundaries: Set<String>, stack: MutableList<DocsElement>) {
        for (index in stack.indices.reversed()) {
            val name = stack[index].name
            if (name in boundaries) return
            if (name in targets) {
                stack.subList(index, stack.size).clear()
                return
            }
        }
    }

    private fun endsBefore(name: String, stack: MutableList<DocsElement>) {
        when (name) {
            "li" -> implyEnd(setOf("li"), setOf("ul", "ol"), stack)
            "td", "th" -> implyEnd(setOf("td", "th"), setOf("tr", "table"), stack)
            "tr" -> implyEnd(setOf("tr"), setOf("table"), stack)
            "tbody", "thead", "tfoot", "caption", "colgroup" -> implyEnd(setOf("tr"), setOf("table"), stack)
            "dt", "dd" -> implyEnd(setOf("dt", "dd"), setOf("dl"), stack)
        }
        if (name in closesParagraph) implyEnd(setOf("p"), buttonScope, stack)
    }

    private fun admit(element: DocsElement, empty: Boolean, cursor: DocsCursor, stack: MutableList<DocsElement>) {
        endsBefore(element.name, stack)
        // A table part outside a table is never shown; its content is read and dropped with it.
        val stray = element.name in tableParts && stack.none { it.name == "table" }
        if (stray) stack.first().dropped = true else stack.last().children += element
        if (element.name in rawText) {
            element.children += DocsHTMLNode.Text(cursor.rawText(element.name))
            return
        }
        if (empty || element.name in voidElements) return
        stack += element
    }
}

package works.nessie.chat

/**
 * A note's text between how a document stores it and how the app's editor holds it. The web editor
 * stores rich text as HTML blocks; the app's editor writes Markdown. A note is read into Markdown,
 * and written back as the same blocks, so a note changed on a phone opens in the web editor as it
 * did before. A note with something the app's editor cannot hold (a picture, a table, a checklist)
 * is read here and changed where it was made, so nothing in it is lost. Kept in step with
 * `FamilyNoteText.swift`, with one difference: this editor writes a backslash before punctuation
 * that Markdown could read as a mark, so words are given to it that way and taken back without.
 */
internal object FamilyNoteText {
    private val blockRoot =
        Regex("""^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section)(?:\s|>)""", RegexOption.IGNORE_CASE)

    /** Stored rich text has an HTML block root (`isKnowledgeHtml` in `admin/src/lib/knowledge-body.ts`). */
    fun isHtml(body: String): Boolean = blockRoot.containsMatchIn(body)

    private val held = setOf(
        "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "br",
        "strong", "b", "em", "i", "s", "del", "strike", "a", "span", "u",
    )

    private class Tag(val closing: Boolean, val name: String, val attributes: String)

    /** A piece of the stored text: words, or a tag. */
    private class Token(val text: String, val tag: Tag?)

    private val tagPattern = Regex("""<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>""")

    private fun tokens(html: String): List<Token> {
        val found = mutableListOf<Token>()
        var cursor = 0
        for (match in tagPattern.findAll(html)) {
            if (match.range.first > cursor) found += Token(html.substring(cursor, match.range.first), null)
            val (closing, name, attributes) = match.destructured
            found += Token("", Tag(closing.isNotEmpty(), name.lowercase(), attributes))
            cursor = match.range.last + 1
        }
        if (cursor < html.length) found += Token(html.substring(cursor), null)
        return found
    }

    /** Whether the app's editor can hold everything in the note. */
    fun editable(html: String): Boolean = tokens(html).all { token ->
        val tag = token.tag ?: return@all true
        tag.name in held && "data-type" !in tag.attributes && "data-checked" !in tag.attributes
    }

    private val entities = mapOf("amp" to "&", "apos" to "'", "gt" to ">", "lt" to "<", "nbsp" to " ", "quot" to "\"")
    private val entityPattern = Regex("&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);")

    fun decode(text: String): String {
        if ('&' !in text) return text
        return entityPattern.replace(text) { match ->
            val entity = match.groupValues[1]
            val point = when {
                entity.startsWith("#x") || entity.startsWith("#X") -> entity.drop(2).toIntOrNull(16)
                entity.startsWith("#") -> entity.drop(1).toIntOrNull()
                else -> null
            }
            when {
                point != null && Character.isValidCodePoint(point) -> String(Character.toChars(point))
                entity.startsWith("#") -> match.value
                else -> entities[entity.lowercase()] ?: match.value
            }
        }
    }

    private fun escape(text: String) = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    /** Words as the editor writes them: a backslash before whatever it could read as a mark. */
    private fun guarded(words: String, before: Char?): String = buildString {
        var previous = before
        for (char in words) {
            if (char in "\\*`[]!#>+-.|~<" || char == '_' && previous?.isLetterOrDigit() != true) append('\\')
            append(char)
            previous = char
        }
    }

    /** Where a character the editor wrote a backslash before is kept while a line's marks are read. */
    private const val HELD = 0xE000
    private val heldRange = HELD + 0x21..HELD + 0x7E

    /** Sets those characters aside, so none is read as a mark. Code keeps its backslashes. */
    private fun hold(markdown: String): String {
        if ('\\' !in markdown) return markdown
        val out = StringBuilder()
        var index = 0
        while (index < markdown.length) {
            val char = markdown[index]
            val next = markdown.getOrNull(index + 1)
            val close = if (char == '`') markdown.indexOf('`', index + 1) else -1
            when {
                close > 0 -> {
                    out.append(markdown, index, close + 1)
                    index = close + 1
                }
                char == '\\' && next != null && next.code in 0x21..0x7E && !next.isLetterOrDigit() -> {
                    out.append((HELD + next.code).toChar())
                    index += 2
                }
                else -> {
                    out.append(char)
                    index++
                }
            }
        }
        return out.toString()
    }

    /** Puts them back as the characters themselves. */
    private fun release(text: String, written: (String) -> String = { it }): String = buildString {
        for (char in text) {
            if (char.code in heldRange) append(written((char.code - HELD).toChar().toString())) else append(char)
        }
    }

    private fun attribute(name: String, attributes: String): String =
        Regex(Regex.escape(name) + "\\s*=\\s*\"([^\"]*)\"", RegexOption.IGNORE_CASE).find(attributes)
            ?.let { decode(it.groupValues[1]) }.orEmpty()

    /** The note as the editor's Markdown: a block a line, lists and quotes kept as runs. */
    fun markdown(html: String): String {
        val reader = Reader()
        tokens(html).forEach { token -> token.tag?.let(reader::tagged) ?: reader.add(token.text) }
        return reader.finished()
    }

    private val spaces = Regex("""\s+""")

    private class Reader {
        /** Each block, and whether it belongs to a run (a list or a quote) that keeps its lines together. */
        private val blocks = mutableListOf<Pair<String, Boolean>>()
        private val text = StringBuilder()
        private var prefix = ""
        private val lists = mutableListOf<Pair<Boolean, Int>>()
        private var quotes = 0
        private var pre = false
        private var code = false
        private val links = mutableListOf<String>()

        fun add(raw: String) {
            val decoded = decode(raw)
            when {
                pre -> text.append(decoded)
                code -> text.append(decoded.replace(spaces, " "))
                else -> text.append(guarded(decoded.replace(spaces, " "), text.lastOrNull()))
            }
        }

        private fun flush() {
            val line = text.toString().trim()
            if (line.isNotEmpty()) blocks += (prefix + line) to (lists.isNotEmpty() || quotes > 0)
            text.setLength(0)
        }

        private val ground: String get() = if (quotes > 0) "> " else ""

        fun tagged(tag: Tag) {
            if (pre && tag.name != "pre") return
            if (mark(tag)) return
            when (tag.name) {
                "p", "div" -> {
                    flush()
                    if (lists.isEmpty()) prefix = ground
                }
                "h1", "h2", "h3", "h4", "h5", "h6" -> {
                    flush()
                    prefix = if (tag.closing) ground else if (tag.name == "h1" || tag.name == "h2") "## " else "### "
                }
                "ul", "ol" -> {
                    flush()
                    if (tag.closing) lists.removeLastOrNull() else lists += (tag.name == "ol") to 0
                    if (lists.isEmpty()) prefix = ground
                }
                "li" -> {
                    flush()
                    if (tag.closing) return
                    val (ordered, count) = lists.removeLastOrNull() ?: return
                    lists += ordered to count + 1
                    prefix = "  ".repeat(lists.size - 1) + if (ordered) "${count + 1}. " else "- "
                }
                "blockquote" -> {
                    flush()
                    quotes = (quotes + if (tag.closing) -1 else 1).coerceAtLeast(0)
                    prefix = ground
                }
                "pre" -> {
                    if (tag.closing) {
                        blocks += ("```\n" + text.toString().trim('\n', '\r') + "\n```") to false
                        text.setLength(0)
                    } else flush()
                    pre = !tag.closing
                }
            }
        }

        /** The marks inside a line; false for a tag that starts or ends a block. */
        private fun mark(tag: Tag): Boolean {
            when (tag.name) {
                "br" -> flush()
                "strong", "b" -> text.append("**")
                "em", "i" -> text.append("*")
                "s", "del", "strike" -> text.append("~~")
                "code" -> {
                    text.append("`")
                    code = !tag.closing
                }
                "a" -> if (tag.closing) {
                    val target = links.removeLastOrNull().orEmpty()
                    if (target.isNotEmpty()) text.append("](").append(target).append(")")
                } else {
                    val target = attribute("href", tag.attributes)
                    links += target
                    if (target.isNotEmpty()) text.append("[")
                }
                else -> return false
            }
            return true
        }

        fun finished(): String {
            flush()
            val result = StringBuilder()
            blocks.forEachIndexed { index, (block, run) ->
                if (index > 0) result.append(if (run && blocks[index - 1].second) "\n" else "\n\n")
                result.append(block)
            }
            return result.toString()
        }
    }

    private val headings = listOf("### " to "h3", "## " to "h2", "# " to "h1")
    private val numbered = Regex("""^\d+\.\s+""")

    /** The editor's Markdown as the blocks a document stores. */
    fun html(markdown: String): String {
        val blocks = mutableListOf<String>()
        var list: String? = null
        val items = mutableListOf<String>()
        val quote = mutableListOf<String>()
        var fence: MutableList<String>? = null
        fun fenced(lines: List<String>) = "<pre><code>" + escape(lines.joinToString("\n")) + "</code></pre>"
        fun close() {
            list?.let { tag -> blocks += "<$tag>" + items.joinToString("") { "<li><p>$it</p></li>" } + "</$tag>" }
            list = null
            items.clear()
            if (quote.isNotEmpty()) {
                blocks += "<blockquote>" + quote.joinToString("") { "<p>$it</p>" } + "</blockquote>"
                quote.clear()
            }
        }
        for (raw in markdown.split("\n")) {
            val line = raw.trim(' ', '\t')
            val open = fence
            if (open != null) {
                if (line.startsWith("```")) {
                    blocks += fenced(open)
                    fence = null
                } else open += raw
                continue
            }
            val heading = headings.firstOrNull { line.startsWith(it.first) }
            val number = numbered.find(line)
            when {
                line.startsWith("```") -> {
                    close()
                    fence = mutableListOf()
                }
                line.isEmpty() -> close()
                heading != null -> {
                    close()
                    blocks += "<${heading.second}>" + inline(line.drop(heading.first.length)) + "</${heading.second}>"
                }
                line.startsWith("- ") || line.startsWith("* ") -> {
                    if (list != "ul") close()
                    list = "ul"
                    items += inline(line.drop(2))
                }
                number != null -> {
                    if (list != "ol") close()
                    list = "ol"
                    items += inline(line.substring(number.range.last + 1))
                }
                line.startsWith(">") -> {
                    if (list != null) close()
                    quote += inline(line.drop(1).trim(' ', '\t'))
                }
                else -> {
                    close()
                    blocks += "<p>" + inline(line) + "</p>"
                }
            }
        }
        fence?.let { blocks += fenced(it) }
        close()
        return if (blocks.isEmpty()) "<p></p>" else blocks.joinToString("")
    }

    private val codeMark = Regex("`([^`]+)`")
    private val linkMark = Regex("""\[([^\]]+)\]\(((?:https?://|mailto:)[^)\s]+)\)""")
    private val strongMark = Regex("""\*\*([^*]+)\*\*""")
    private val starMark = Regex("""(?<![\w*])\*([^*\s][^*]*)\*(?![\w*])""")
    private val underscoreMark = Regex("""(?<![\w_])_([^_\s][^_]*)_(?![\w_])""")
    private val strikeMark = Regex("""~~([^~]+)~~""")

    /** One line's marks as tags. Code is set aside first, so nothing inside it is read as a mark. */
    private fun inline(markdown: String): String {
        val kept = mutableListOf<String>()
        var text = codeMark.replace(escape(hold(markdown))) { match ->
            kept += "<code>" + match.groupValues[1] + "</code>"
            "\u0001${kept.size - 1}\u0002"
        }
        text = linkMark.replace(text) { "<a href=\"${it.groupValues[2]}\">${it.groupValues[1]}</a>" }
        text = strongMark.replace(text) { "<strong>${it.groupValues[1]}</strong>" }
        text = starMark.replace(text) { "<em>${it.groupValues[1]}</em>" }
        text = underscoreMark.replace(text) { "<em>${it.groupValues[1]}</em>" }
        text = strikeMark.replace(text) { "<s>${it.groupValues[1]}</s>" }
        kept.forEachIndexed { index, code -> text = text.replace("\u0001$index\u0002", code) }
        return release(text, ::escape)
    }

    /** The longest line a note's row shows; the page's `summary` holds the same line. */
    const val LINE_LENGTH = 140

    /** The first line of a note's text, for its row: without its marks, at most `LINE_LENGTH`. */
    fun line(markdown: String): String? {
        val first = release(FamilyChats.plainLine(hold(markdown)))
        return when {
            first.isEmpty() -> null
            first.length <= LINE_LENGTH -> first
            else -> first.take(LINE_LENGTH - 1).trim() + "…"
        }
    }
}

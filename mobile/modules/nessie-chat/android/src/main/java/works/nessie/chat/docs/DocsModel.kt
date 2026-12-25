package works.nessie.chat

/** A text style a run carries. The web editor stores each as its own element, outermost first in [nesting]. */
enum class DocsMark {
    Bold, Italic, Strike, Underline, Code;

    companion object {
        /** The order the web editor nests marked text in. A link always wraps everything else. */
        val nesting = listOf(Bold, Code, Italic, Strike, Underline)
    }
}

/** One piece of a line: text with its styles, a link, a link to another page, a mention, or a line break. */
sealed class DocsInline {
    abstract val words: String
    abstract val marks: Set<DocsMark>

    /** Styles and destination together: two runs with the same signature sit in one group of elements. */
    val signature: String get() {
        val styles = DocsMark.nesting.filter { it in marks }.joinToString(",") { it.name.lowercase() }
        return when (this) {
            is LineBreak -> "br"
            is Wikilink -> "wiki:$pageID:$title"
            is Mention -> "mention:$id:$text"
            is Text -> "t:$styles"
            is Link -> "l:$element:$href:$styles"
        }
    }

    /** Text a person can type over: a run or a link, as opposed to an atom. */
    val isWords: Boolean get() = this is Words

    data class Text(override val words: String, override val marks: Set<DocsMark> = emptySet()) : DocsInline(), Words

    /** [element] tells the `a` elements of a line apart: two links to one address side by side stay two. */
    data class Link(
        override val words: String,
        override val marks: Set<DocsMark>,
        val href: String,
        val element: Int = 1,
    ) : DocsInline(), Words

    /** [pageID] is empty while the page it names does not exist yet. */
    data class Wikilink(val title: String, val pageID: String) : DocsInline() {
        override val words: String get() = title
        override val marks: Set<DocsMark> get() = emptySet()
    }

    data class Mention(val id: String, val label: String, val text: String) : DocsInline() {
        override val words: String get() = text
        override val marks: Set<DocsMark> get() = emptySet()
    }

    data object LineBreak : DocsInline() {
        override val words: String get() = "\n"
        override val marks: Set<DocsMark> get() = emptySet()
    }

    /** A run or a link: something made of words. */
    interface Words
}

/** The same run with other styles. Atoms keep none. */
internal fun DocsInline.styled(styles: Set<DocsMark>): DocsInline = when (this) {
    is DocsInline.Text -> DocsInline.Text(words, styles)
    is DocsInline.Link -> DocsInline.Link(words, styles, href, element)
    else -> this
}

/** The same run saying something else. Atoms keep what they say. */
internal fun DocsInline.replacingWords(value: String): DocsInline = when (this) {
    is DocsInline.Text -> DocsInline.Text(value, marks)
    is DocsInline.Link -> DocsInline.Link(value, marks, href, element)
    else -> this
}

/** The number for a link that joins none of the ones already in the line. */
internal val List<DocsInline>.docsNextLink: Int
    get() = 1 + (filterIsInstance<DocsInline.Link>().maxOfOrNull { it.element } ?: 0)

data class DocsListItem(val checked: Boolean?, val blocks: List<DocsBlock>)

data class DocsTableCell(
    val blocks: List<DocsBlock>,
    val header: Boolean,
    val colspan: Int = 1,
    val rowspan: Int = 1,
    /** Fixed pixel widths of the spanned columns; empty when the column sizes itself. */
    val widths: List<Int> = emptyList(),
)

/** A block of a stored document: what the web editor writes between its paragraphs. */
sealed class DocsBlock {
    abstract val words: String

    /** A paragraph or a heading: a line of running text. A list item starts with one. */
    val isTextBlock: Boolean get() = this is Paragraph || this is Heading

    /** The first line of a block, for lists and previews. */
    val firstLine: String get() = words.lineSequence().firstOrNull { it.isNotEmpty() } ?: ""

    data class Paragraph(val items: List<DocsInline>) : DocsBlock() {
        override val words: String get() = items.joinToString("") { it.words }
    }

    data class Heading(val level: Int, val items: List<DocsInline>) : DocsBlock() {
        override val words: String get() = items.joinToString("") { it.words }
    }

    data class Quote(val blocks: List<DocsBlock>) : DocsBlock() {
        override val words: String get() = blocks.joinToString("\n") { it.words }
    }

    data class ListBlock(
        val ordered: Boolean,
        val start: Int,
        val tasks: Boolean,
        val items: List<DocsListItem>,
    ) : DocsBlock() {
        override val words: String
            get() = items.joinToString("\n") { item -> item.blocks.joinToString("") { it.words } }
    }

    data class Code(val language: String, val text: String) : DocsBlock() {
        override val words: String get() = text
    }

    data class Table(val rows: List<List<DocsTableCell>>) : DocsBlock() {
        override val words: String get() = rows.joinToString("\n") { row ->
            row.joinToString(" ") { cell -> cell.blocks.joinToString("") { it.words } }
        }
    }

    data class Image(val source: String, val alternate: String, val title: String) : DocsBlock() {
        override val words: String get() = alternate
    }

    data object Rule : DocsBlock() {
        override val words: String get() = ""
    }

    /** A dashboard widget the page only refers to by its id. */
    data class Embed(val id: String) : DocsBlock() {
        override val words: String get() = ""
    }

    /** Something the editor here cannot write back. Its words are kept so nothing reads as missing. */
    data class Unsupported(val kind: String, val text: String) : DocsBlock() {
        override val words: String get() = text
    }
}

/**
 * A stored document as the app reads it: typed blocks, what it was written in, and whether the editor here can
 * write it back without losing anything.
 */
data class DocsContent(
    val blocks: List<DocsBlock>, val source: Source, val editable: Boolean,
    /** The stored Markdown, edited as its own text as the web's editor does. Null for a rich-text body. */
    val markdown: String? = null,
) {
    enum class Source { Html, Markdown }

    val words: String get() = blocks.joinToString("\n") { it.words }

    /** The words on one line to be read in passing, cut between two of them. */
    fun line(longest: Int): String {
        var line = ""
        for (word in words.split(Regex("\\s+")).filter(String::isNotEmpty)) {
            val next = if (line.isEmpty()) word else "$line $word"
            if (line.isNotEmpty() && next.length > longest) return "$line…"
            line = next
        }
        return line
    }

    companion object {
        val empty = DocsContent(emptyList(), Source.Html, editable = true)

        /** What a save writes: the Markdown exactly as typed, or the blocks as the web editor writes them. */
        fun stored(markdown: String?, blocks: List<DocsBlock>): String = markdown ?: DocsHTMLWriter.document(blocks)

        /** Whether words held on the device belong in the Markdown field rather than in the line editor. */
        fun heldAsSource(body: String, markdown: String?): Boolean =
            markdown != null || (body.isNotEmpty() && !DocsHTMLReader.isRichText(body))

        /** Each source format reaches its own parser; Markdown never enters the HTML reader. */
        fun read(body: String): DocsContent {
            val trimmed = body.trim()
            if (trimmed.isEmpty()) return empty
            if (!DocsHTMLReader.isRichText(trimmed)) return DocsMarkdownReader.read(body)
            return DocsHTMLReader.read(trimmed)
        }
    }
}

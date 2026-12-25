package works.nessie.chat

/**
 * Turns the elements of a stored document into blocks. It keeps what the web editor keeps, leaves out what it
 * leaves out, and holds on to the words of anything no editor here can draw.
 */
internal class DocsHTMLReader private constructor() {
    /** Where the running text of a container gathers before it becomes a paragraph. */
    private class Flow {
        val blocks = mutableListOf<DocsBlock>()
        val line = mutableListOf<DocsInline>()
    }

    /** The `a` element the text being read stands in. */
    private data class Anchor(val href: String, val element: Int)

    /** How many links have been opened so far. */
    private var links = 0

    /** False once something was met that an editor here cannot write back. */
    private var lossless = true

    /** The blocks a container holds. Loose text becomes paragraphs. */
    private fun blocksOf(container: DocsElement): List<DocsBlock> {
        val flow = Flow()
        content(container.children, emptySet(), null, flow)
        flush(flow)
        return flow.blocks
    }

    private fun content(nodes: List<DocsHTMLNode>, marks: Set<DocsMark>, anchor: Anchor?, flow: Flow) {
        for (node in nodes) {
            when (node) {
                is DocsHTMLNode.Text -> write(node.value, marks, anchor, flow)
                is DocsElement -> visit(node, marks, anchor, flow)
            }
        }
    }

    private fun visit(element: DocsElement, marks: Set<DocsMark>, anchor: Anchor?, flow: Flow) {
        val styled = style(element, stylesOf(element, marks))
        when (element.name) {
            "br" -> flow.line += DocsInline.LineBreak
            "img" -> {
                flush(flow)
                image(element)?.let { flow.blocks += it }
            }
            "p" -> textBlock(element, 0, styled, anchor, flow)
            "h1", "h2", "h3", "h4", "h5", "h6" ->
                textBlock(element, element.name.drop(1).toIntOrNull() ?: 1, styled, anchor, flow)
            "blockquote" -> {
                flush(flow)
                flow.blocks += DocsBlock.Quote(blocksOf(element))
            }
            "ul", "ol", "li" -> {
                flush(flow)
                flow.blocks += list(element)
            }
            "pre" -> {
                flush(flow)
                flow.blocks += code(element)
            }
            "hr" -> {
                flush(flow)
                flow.blocks += DocsBlock.Rule
            }
            "table" -> {
                flush(flow)
                flow.blocks += table(element)
            }
            else -> pass(element, styled, anchor ?: link(element), flow)
        }
    }

    /** An element with no block of its own: a style, a link, a page link, a mention, or a container of blocks. */
    private fun pass(element: DocsElement, marks: Set<DocsMark>, anchor: Anchor?, flow: Flow) {
        if (element.name in ignored) return
        if (element.name in foreign) return keep(element, flow)
        atom(element)?.let {
            flow.line += it
            return
        }
        if (element.name == "div") {
            val identifier = element.attribute("data-dashboard-embed-id")
            if (identifier != null) {
                flush(flow)
                flow.blocks += DocsBlock.Embed(identifier)
                return
            }
        }
        val boundary = element.name in boundaries
        if (boundary) flush(flow)
        content(element.children, marks, anchor, flow)
        if (boundary) flush(flow)
    }

    /** A `span` that names a person, or an `a` that names another page. */
    private fun atom(element: DocsElement): DocsInline? {
        if (element.name == "span" && element.attribute("data-type") == "mention") {
            val label = element.attribute("data-label").orEmpty()
            val shown = if (element.text.isEmpty()) label else element.text
            return DocsInline.Mention(element.attribute("data-id").orEmpty(), label, shown)
        }
        if (element.name != "a" || element.attribute("href") != null) return null
        element.attribute("data-kb-page-id")?.let { return DocsInline.Wikilink(element.text, it) }
        element.attribute("data-kb-unresolved-title")?.let {
            return DocsInline.Wikilink(if (it.isEmpty()) element.text else it, "")
        }
        return null
    }

    private fun link(element: DocsElement): Anchor? {
        val href = element.attribute("href")?.takeIf(::isAllowedLink) ?: return null
        links += 1
        return Anchor(href, links)
    }

    /** The styles an element adds to the ones around it. */
    private fun stylesOf(element: DocsElement, adding: Set<DocsMark>): Set<DocsMark> {
        val mark = when (element.name) {
            "b", "strong" -> DocsMark.Bold
            "i", "em" -> DocsMark.Italic
            "s", "strike", "del" -> DocsMark.Strike
            "u" -> DocsMark.Underline
            "code" -> DocsMark.Code
            else -> null
        }
        return style(element, if (mark == null) adding else adding + mark)
    }

    /** Text as the web editor reads it: runs of spaces are one space, and no space opens or closes a paragraph. */
    private fun write(raw: String, marks: Set<DocsMark>, anchor: Anchor?, flow: Flow) {
        var value = loose.replace(raw, " ")
        if (value.startsWith(" ") && opensLine(flow.line)) value = value.substring(1)
        if (value.isEmpty()) return
        val run = if (anchor != null) {
            DocsInline.Link(value, marks, anchor.href, anchor.element)
        } else {
            DocsInline.Text(value, marks)
        }
        val last = flow.line.lastOrNull()
        if (last != null && last.signature == run.signature) {
            flow.line[flow.line.size - 1] = last.replacingWords(last.words + value)
        } else {
            flow.line += run
        }
    }

    /** Nothing stands before this text, or what does ends in a space or a line break. */
    private fun opensLine(line: List<DocsInline>): Boolean {
        val last = line.lastOrNull() ?: return true
        if (last is DocsInline.LineBreak) return true
        return last.words.lastOrNull()?.isWhitespace() == true
    }

    /** Ends the paragraph being gathered. Spaces at its end are not part of it. */
    private fun flush(flow: Flow) {
        if (flow.line.isEmpty()) return
        val last = flow.line.last()
        if (last.isWords) {
            val kept = trailing.replace(last.words, "")
            if (kept.isEmpty()) flow.line.removeAt(flow.line.size - 1)
            else if (kept != last.words) flow.line[flow.line.size - 1] = last.replacingWords(kept)
        }
        flow.blocks += DocsBlock.Paragraph(numbered(flow.line))
        flow.line.clear()
    }

    private fun numbered(line: List<DocsInline>): List<DocsInline> {
        val numbers = mutableMapOf<Int, Int>()
        return line.map { item ->
            if (item !is DocsInline.Link) return@map item
            item.copy(element = numbers.getOrPut(item.element) { numbers.size + 1 })
        }
    }

    /** A paragraph or heading of its own, even when it is empty. */
    private fun textBlock(element: DocsElement, level: Int, marks: Set<DocsMark>, anchor: Anchor?, flow: Flow) {
        flush(flow)
        content(element.children, marks, anchor, flow)
        if (flow.line.isEmpty()) {
            val empty: DocsBlock =
                if (level == 0) DocsBlock.Paragraph(emptyList()) else DocsBlock.Heading(level, emptyList())
            flow.blocks += empty
            return
        }
        flush(flow)
        val last = flow.blocks.lastOrNull()
        if (level > 0 && last is DocsBlock.Paragraph) {
            flow.blocks[flow.blocks.size - 1] = DocsBlock.Heading(level, last.items)
        }
    }

    private fun list(element: DocsElement): List<DocsBlock> {
        val ordered = element.name == "ol"
        val tasks = element.attribute("data-type") == "taskList"
        val items = mutableListOf<DocsListItem>()
        val stray = Flow()
        for (child in element.children) {
            val item = child as? DocsElement
            if (item == null || item.name != "li") {
                content(listOf(child), emptySet(), null, stray)
                continue
            }
            flush(stray)
            if (stray.blocks.isNotEmpty()) {
                items += DocsListItem(null, stray.blocks.toList())
                stray.blocks.clear()
            }
            items += listItem(item, tasks)
        }
        flush(stray)
        if (stray.blocks.isNotEmpty()) items += DocsListItem(null, stray.blocks.toList())
        if (items.isEmpty()) return emptyList()
        val start = if (ordered) maxOf(1, element.attribute("start")?.toIntOrNull() ?: 1) else 1
        return listOf(DocsBlock.ListBlock(ordered, start, tasks, items))
    }

    /** An item starts with a paragraph, as the web editor requires; a task keeps its tick. */
    private fun listItem(element: DocsElement, tasks: Boolean): DocsListItem {
        val checked = when {
            tasks || element.attribute("data-type") == "taskItem" ->
                element.attribute("data-checked").let { it == "true" || it == "" }
            else -> null
        }
        val body = if (tasks) element.elements.firstOrNull { it.name == "div" } ?: element else element
        val blocks = blocksOf(body)
        val filled = when {
            blocks.isEmpty() -> listOf(DocsBlock.Paragraph(emptyList()))
            !blocks[0].isTextBlock -> listOf(DocsBlock.Paragraph(emptyList())) + blocks
            else -> blocks
        }
        return DocsListItem(checked, filled)
    }

    /** A code block keeps every space and line as written; a `br` inside stands for a line. */
    private fun code(element: DocsElement): DocsBlock {
        fun verbatim(node: DocsHTMLNode): String = when (node) {
            is DocsHTMLNode.Text -> node.value
            is DocsElement -> if (node.name == "br") "\n" else node.children.joinToString("") { verbatim(it) }
        }
        return DocsBlock.Code(element.innerLanguage.orEmpty(), element.children.joinToString("") { verbatim(it) })
    }

    private fun table(element: DocsElement): List<DocsBlock> {
        val rows = mutableListOf<List<DocsTableCell>>()
        var caption = emptyList<DocsBlock>()
        for (child in element.elements) {
            when (child.name) {
                "tr" -> row(child).takeIf { it.isNotEmpty() }?.let { rows += it }
                "caption" -> caption = blocksOf(child)
                "thead", "tbody", "tfoot" -> child.elements.filter { it.name == "tr" }.map { row(it) }
                    .filter { it.isNotEmpty() }.forEach { rows += it }
            }
        }
        if (rows.isEmpty()) return caption
        return listOf(DocsBlock.Table(rows)) + caption
    }

    /** The cells of one row, in order. */
    private fun row(element: DocsElement): List<DocsTableCell> =
        element.elements.filter { it.name == "td" || it.name == "th" }.map { cell(it) }

    private fun cell(element: DocsElement): DocsTableCell {
        fun number(key: String) = maxOf(1, element.attribute(key)?.toIntOrNull() ?: 1)
        val blocks = blocksOf(element).ifEmpty { listOf(DocsBlock.Paragraph(emptyList())) }
        val widths = element.attribute("colwidth").orEmpty().split(',').mapNotNull { it.toIntOrNull() }
        return DocsTableCell(blocks, element.name == "th", number("colspan"), number("rowspan"), widths)
    }

    private fun image(element: DocsElement): DocsBlock? {
        val source = element.attribute("src").orEmpty()
        val alternate = element.attribute("alt").orEmpty()
        if (isEmbeddedPicture(source)) {
            return DocsBlock.Image(source, alternate, element.attribute("title").orEmpty())
        }
        lossless = false
        return if (alternate.isEmpty()) null else DocsBlock.Unsupported("image", alternate)
    }

    /** Content that holds more than words. What it says is kept where it stood. */
    private fun keep(element: DocsElement, flow: Flow) {
        flush(flow)
        val text = element.text.split('\n').map { line -> line.trim { it in plainSpaces }.toString() }
            .filter { it.isNotEmpty() }.joinToString("\n")
        if (text.isEmpty()) return
        lossless = false
        flow.blocks += DocsBlock.Unsupported(element.name, text)
    }

    companion object {
        /** Elements that end the paragraph before them and the one after them, as they do on the web. */
        private val boundaries = setOf(
            "address", "article", "aside", "body", "canvas", "center", "dd", "details", "dialog", "dir", "div",
            "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "hgroup", "html", "legend", "main",
            "menu", "nav", "noscript", "output", "section", "summary",
        )
        /** Content that holds more than words. Its words are kept; the document is then no longer safe to rewrite. */
        private val foreign = setOf(
            "applet", "audio", "button", "embed", "frameset", "iframe", "input", "marquee", "math", "meter",
            "object", "progress", "select", "svg", "textarea", "video",
        )
        /** Content a browser never shows. Its words are not part of the document. */
        private val ignored = setOf("head", "noscript", "script", "style", "template", "title")
        private val schemes = listOf("http", "https", "ftp", "ftps", "mailto", "tel", "callto", "sms", "cid", "xmpp")
        private const val plainSpaces = " \t\r\u000B\u000C"
        private val loose = Regex("[ \\t\\n\\x{0B}\\x{0C}\\r]+")
        private val trailing = Regex("[ \\t\\n\\x{0B}\\x{0C}\\r]+$")
        private val picture = Regex("^data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$")
        private val richText = Regex(
            "^\\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section|hr|br|img)(?:\\s|/?>)", RegexOption.IGNORE_CASE,
        )

        /**
         * A document is editable only when a save would keep all of it: nothing outside the writer's vocabulary,
         * and what is written reads back as the same blocks.
         */
        fun read(body: String): DocsContent {
            val (tree, blocks, lossless) = parsed(body)
            val editable = lossless && DocsHTMLFidelity.keeps(tree) &&
                parsed(DocsHTMLWriter.html(blocks)).second == blocks
            return DocsContent(blocks, DocsContent.Source.Html, editable)
        }

        private fun parsed(body: String): Triple<DocsElement, List<DocsBlock>, Boolean> {
            val reader = DocsHTMLReader()
            val tree = DocsHTMLTree.parse(body)
            val blocks = reader.blocksOf(tree)
            return Triple(tree, blocks, reader.lossless)
        }

        /**
         * Rich text starts with a block element, by the web's `isKnowledgeHtml`. Anything else is Markdown and
         * never enters the HTML reader.
         */
        fun isRichText(body: String): Boolean = richText.containsMatchIn(body)

        /** Whether a picture travels inside the document. The web editor keeps no other kind. */
        fun isEmbeddedPicture(source: String): Boolean =
            source.length <= 7 * 1024 * 1024 && !source.contains('\n') && picture.matches(source)

        /** The destinations a link may have. `javascript:` and `data:` are not among them. */
        fun isAllowedLink(href: String): Boolean {
            val value = href.filter { !it.isWhitespace() }
            if (value.isEmpty()) return false
            val colon = value.indexOf(':')
            if (colon <= 0 || !value[0].isLetter()) return true
            val scheme = value.substring(0, colon).lowercase()
            return scheme.all { it.isLetterOrDigit() || it in "+-." } && scheme in schemes
        }

        /** What a `style` attribute says about the weight, slant and line of the text. */
        private fun style(element: DocsElement, marks: Set<DocsMark>): Set<DocsMark> {
            val source = element.attribute("style")?.lowercase() ?: return marks
            val result = marks.toMutableSet()
            for (declaration in source.split(';')) {
                val parts = declaration.split(':', limit = 2)
                    .map { part -> part.trim { it in plainSpaces }.toString() }
                if (parts.size != 2) continue
                val value = parts[1]
                val weight = value.toIntOrNull() ?: 0
                when (parts[0]) {
                    "font-weight" -> set(DocsMark.Bold, value == "bold" || value == "bolder" || weight >= 500, result)
                    "font-style" -> set(DocsMark.Italic, value == "italic", result)
                    "text-decoration", "text-decoration-line" -> {
                        set(DocsMark.Underline, value.contains("underline"), result)
                        set(DocsMark.Strike, value.contains("line-through"), result)
                    }
                }
            }
            return result
        }

        private fun set(mark: DocsMark, on: Boolean, marks: MutableSet<DocsMark>) {
            if (on) marks += mark else marks -= mark
        }
    }
}

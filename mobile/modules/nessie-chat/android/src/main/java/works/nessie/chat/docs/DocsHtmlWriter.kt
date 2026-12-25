package works.nessie.chat

/** Writes blocks back the way the web editor stores them: the same elements, nested in the same order. */
internal object DocsHTMLWriter {
    /** The element of each mark, in the order the web editor nests them. A link wraps everything else. */
    private val elements = mapOf(
        DocsMark.Bold to "strong", DocsMark.Code to "code", DocsMark.Italic to "em", DocsMark.Strike to "s",
        DocsMark.Underline to "u",
    )
    private const val cellWidth = 25

    fun html(blocks: List<DocsBlock>): String = blocks.joinToString("") { block(it) }

    /**
     * A whole body. One that would open with a picture or a divider gets an empty paragraph first, because the
     * web reads a body that does not start with a block element as Markdown.
     */
    fun document(blocks: List<DocsBlock>): String {
        val body = html(blocks)
        return if (body.isEmpty() || DocsHTMLReader.isRichText(body)) body else "<p></p>$body"
    }

    fun block(value: DocsBlock): String = when (value) {
        is DocsBlock.Paragraph -> "<p>" + inline(value.items) + "</p>"
        is DocsBlock.Heading -> "<h${value.level}>" + inline(value.items) + "</h${value.level}>"
        is DocsBlock.Quote -> "<blockquote>" + html(value.blocks) + "</blockquote>"
        is DocsBlock.ListBlock -> list(value.ordered, value.start, value.tasks, value.items)
        is DocsBlock.Code -> code(value.language, value.text)
        is DocsBlock.Table -> table(value.rows)
        is DocsBlock.Image -> picture(value.source, value.alternate, value.title)
        DocsBlock.Rule -> "<hr>"
        is DocsBlock.Embed -> "<div data-dashboard-embed-id=\"" + attribute(value.id) + "\"></div>"
        // Such a block only exists in a document that opens read-only, so it is never written.
        is DocsBlock.Unsupported -> ""
    }

    /** An element around a run of text: a link or a style. */
    /** [element] is set for a link, so one `a` never takes in the text of the next, even to the same address. */
    private data class Tag(val open: String, val close: String, val element: Int = 0)

    /** A link or a style stays open for as long as neighbouring runs share it, as the web writes it. */
    fun inline(items: List<DocsInline>): String {
        val result = StringBuilder()
        var open = emptyList<Tag>()
        items.forEachIndexed { index, item ->
            val wanted = tags(index, items)
            val kept = shared(open, wanted)
            for (tag in open.drop(kept).asReversed()) result.append(tag.close)
            for (tag in wanted.drop(kept)) result.append(tag.open)
            open = wanted
            result.append(content(item))
        }
        for (tag in open.asReversed()) result.append(tag.close)
        return result.toString()
    }

    private fun shared(first: List<Tag>, second: List<Tag>): Int =
        first.zip(second).takeWhile { (one, two) -> one == two }.size

    /** The elements around a run, outermost first. A line break stays inside what both its neighbours share. */
    private fun tags(index: Int, items: List<DocsInline>): List<Tag> {
        val item = items[index]
        if (item == DocsInline.LineBreak) {
            val before = (index - 1 downTo 0).firstOrNull { items[it] != DocsInline.LineBreak } ?: return emptyList()
            val after = (index + 1 until items.size).firstOrNull { items[it] != DocsInline.LineBreak }
                ?: return emptyList()
            val first = tags(before, items)
            return first.take(shared(first, tags(after, items)))
        }
        if (!item.isWords) return emptyList()
        val link = (item as? DocsInline.Link)?.let {
            val open = "<a target=\"_blank\" rel=\"noopener noreferrer nofollow\" href=\"" + attribute(it.href) + "\">"
            Tag(open, "</a>", it.element)
        }
        val styles = DocsMark.nesting.filter { it in item.marks }.mapNotNull { elements[it] }
        return listOfNotNull(link) + styles.map { Tag("<$it>", "</$it>") }
    }

    private fun content(item: DocsInline): String = when (item) {
        DocsInline.LineBreak -> "<br>"
        is DocsInline.Wikilink -> wikilink(item.title, item.pageID)
        is DocsInline.Mention -> mention(item)
        is DocsInline.Text -> escaped(item.words)
        is DocsInline.Link -> escaped(item.words)
    }

    private fun mention(value: DocsInline.Mention): String =
        "<span data-type=\"mention\" data-id=\"" + attribute(value.id) + "\" data-label=\"" + attribute(value.label) +
            "\">" + escaped(value.text) + "</span>"

    private fun wikilink(title: String, pageID: String): String {
        val key = if (pageID.isEmpty()) "data-kb-unresolved-title" else "data-kb-page-id"
        val named = if (pageID.isEmpty()) title else pageID
        val style = if (pageID.isEmpty()) "kb-wikilink kb-wikilink-unresolved" else "kb-wikilink"
        return "<a $key=\"" + attribute(named) + "\" class=\"$style\">" + escaped(title) + "</a>"
    }

    private fun list(ordered: Boolean, start: Int, tasks: Boolean, items: List<DocsListItem>): String {
        val tag = if (ordered) "ol" else "ul"
        val open = StringBuilder("<").append(tag)
        if (ordered && start != 1) open.append(" start=\"").append(start).append('"')
        if (tasks) open.append(" data-type=\"taskList\"")
        return open.append('>').append(items.joinToString("") { item(it) })
            .append("</").append(tag).append('>').toString()
    }

    private fun item(value: DocsListItem): String {
        val checked = value.checked ?: return "<li>" + html(value.blocks) + "</li>"
        val state = if (checked) "true" else "false"
        val tick = if (checked) " checked=\"checked\"" else ""
        return "<li data-type=\"taskItem\" data-checked=\"$state\"><label><input type=\"checkbox\"$tick>" +
            "<span></span></label><div>" + html(value.blocks) + "</div></li>"
    }

    private fun code(language: String, text: String): String {
        val css = if (language.isEmpty()) "" else " class=\"language-" + attribute(language) + "\""
        return "<pre><code$css>" + escaped(text) + "</code></pre>"
    }

    /** The first row decides the columns: how many there are and which ones have a fixed width. */
    private fun table(rows: List<List<DocsTableCell>>): String {
        val widths = rows.firstOrNull().orEmpty().flatMap { part ->
            List(part.colspan) { if (it < part.widths.size) part.widths[it] else 0 }
        }
        val total = widths.sumOf { maxOf(it, cellWidth) }
        val fixed = widths.isNotEmpty() && widths.all { it > 0 }
        val style = if (fixed) "width: ${total}px" else "min-width: ${total}px"
        val columns = widths.joinToString("") {
            if (it > 0) "<col style=\"width: ${maxOf(it, cellWidth)}px;\">" else "<col style=\"min-width: 25px;\">"
        }
        val body = rows.joinToString("") { row -> "<tr>" + row.joinToString("") { cell(it) } + "</tr>" }
        return "<div class=\"tableWrapper\"><table style=\"$style;\"><colgroup>$columns</colgroup><tbody>$body" +
            "</tbody></table></div>"
    }

    private fun cell(value: DocsTableCell): String {
        val tag = if (value.header) "th" else "td"
        val open = StringBuilder("<").append(tag)
        if (value.colspan != 1) open.append(" colspan=\"").append(value.colspan).append('"')
        if (value.rowspan != 1) open.append(" rowspan=\"").append(value.rowspan).append('"')
        if (value.widths.isNotEmpty()) {
            open.append(" colwidth=\"").append(value.widths.joinToString(",")).append('"')
        }
        return open.append('>').append(html(value.blocks)).append("</").append(tag).append('>').toString()
    }

    private fun picture(source: String, alternate: String, title: String): String {
        val caption = if (title.isEmpty()) "" else " title=\"" + attribute(title) + "\""
        return "<img src=\"" + attribute(source) + "\" alt=\"" + attribute(alternate) + "\"" + caption +
            " class=\"max-w-full h-auto\">"
    }

    /** A document escapes what would read as markup. Quotes stay as written. */
    fun escaped(value: String): String = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        .replace(DocsEntities.nbsp, "&nbsp;")

    /** An attribute value escapes the quote that would end it and the character that opens an entity. */
    private fun attribute(value: String): String = value.replace("&", "&amp;").replace("\"", "&quot;")
        .replace(DocsEntities.nbsp, "&nbsp;")
}

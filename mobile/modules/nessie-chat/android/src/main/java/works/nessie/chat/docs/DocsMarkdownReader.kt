package works.nessie.chat

import works.nessie.ui.NessieRichRun

/**
 * A body written in Markdown, as an agent, a report or an import leaves it. The blocks are for reading; editing
 * works on the stored text itself, so nothing the reader cannot draw is lost.
 */
internal object DocsMarkdownReader {
    private val headingLine = Regex("^ {0,3}(#{1,6})[ \\t]+.+$")
    private val quoteMark = Regex("^ {0,3}> ?")
    private val fenceLine = Regex("^ {0,3}(`{3,}|~{3,})")

    fun read(body: String): DocsContent = DocsContent(
        blocks(transcriptParts(body), headingLevels(body)), DocsContent.Source.Markdown, editable = true,
        markdown = body,
    )

    /**
     * The level of every heading, in the order the parts come in. A transcript part keeps only the words of a
     * heading, so its `#` marks are counted here, outside code fences and inside quotes, on the lines the fences
     * leave once the loose ones are made blocks.
     */
    private fun headingLevels(body: String): ArrayDeque<Int> {
        val levels = ArrayDeque<Int>()
        var fence: String? = null
        for (source in normalizeTranscriptFences(body.lines())) {
            var line = source
            while (quoteMark.containsMatchIn(line)) line = line.replaceFirst(quoteMark, "")
            val mark = fenceLine.find(line)?.groupValues?.get(1)
            val open = fence
            if (open != null) {
                if (mark != null && mark.startsWith(open) && line.trim().trimStart(open.first()).isBlank()) {
                    fence = null
                }
            } else if (mark != null) {
                fence = mark
            } else {
                headingLine.find(line)?.let { levels.add(it.groupValues[1].length) }
            }
        }
        return levels
    }

    private fun blocks(parts: List<TranscriptPart>, levels: ArrayDeque<Int>): List<DocsBlock> {
        val result = mutableListOf<DocsBlock>()
        var index = 0
        while (index < parts.size) {
            val part = parts[index]
            if (part.marker == null) {
                result += single(part, levels)
                index++
                continue
            }
            val indent = part.indent
            var end = index + 1
            while (end < parts.size && parts[end].marker != null && parts[end].indent >= indent) end++
            result += list(parts.subList(index, end), indent, levels)
            index = end
        }
        return result
    }

    /** A list where any item has a tick is a task list. Items indented further belong to the item above them. */
    private fun list(parts: List<TranscriptPart>, indent: Int, levels: ArrayDeque<Int>): DocsBlock {
        val tasks = parts.any { it.checked != null }
        val ordered = parts.first().marker?.firstOrNull()?.isDigit() == true
        val items = mutableListOf<DocsListItem>()
        var index = 0
        while (index < parts.size) {
            var end = index + 1
            while (end < parts.size && parts[end].indent > indent) end++
            val nested = if (end > index + 1) blocks(parts.subList(index + 1, end), levels) else emptyList()
            val checked = parts[index].checked ?: if (tasks) false else null
            items += DocsListItem(checked, listOf(DocsBlock.Paragraph(runs(parts[index].runs))) + nested)
            index = end
        }
        val start = if (ordered) parts.first().marker?.filter(Char::isDigit)?.toIntOrNull() ?: 1 else 1
        return DocsBlock.ListBlock(ordered, start, tasks, items)
    }

    private fun single(part: TranscriptPart, levels: ArrayDeque<Int>): DocsBlock = when {
        part.rule -> DocsBlock.Rule
        part.code -> DocsBlock.Code(part.language, part.text)
        part.quote -> DocsBlock.Quote(blocks(part.children, levels))
        part.table.isNotEmpty() -> DocsBlock.Table(
            listOf(part.table.first().map { cell(it, header = true) }) +
                part.table.drop(1).map { row -> row.map { cell(it, header = false) } },
        )
        part.heading -> DocsBlock.Heading(levels.removeFirstOrNull() ?: 1, runs(part.runs))
        else -> DocsBlock.Paragraph(runs(part.runs))
    }

    private fun cell(source: String, header: Boolean): DocsTableCell =
        DocsTableCell(listOf(DocsBlock.Paragraph(runs(transcriptRuns(source)))), header)

    /** Runs that share their styles and their destination read as one. */
    private fun runs(source: List<NessieRichRun>): List<DocsInline> {
        val result = mutableListOf<DocsInline>()
        for (run in source) {
            val marks = buildSet {
                if (run.bold) add(DocsMark.Bold)
                if (run.italic) add(DocsMark.Italic)
                if (run.strike) add(DocsMark.Strike)
                if (run.underline) add(DocsMark.Underline)
                if (run.code) add(DocsMark.Code)
            }
            val item = run.target?.let { DocsInline.Link(run.text, marks, it) } ?: DocsInline.Text(run.text, marks)
            val last = result.lastOrNull()
            if (last != null && last.signature == item.signature) {
                result[result.size - 1] = last.replacingWords(last.words + run.text)
            } else {
                result += item
            }
        }
        return result
    }
}

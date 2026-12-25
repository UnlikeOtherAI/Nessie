package works.nessie.ui

import androidx.compose.ui.text.TextRange
import works.nessie.ui.NessieRichTextCommand as Tool

/** One replacement in the source. `caret` counts from the start of the new source. */
internal data class LiteralEdit(
    val start: Int,
    val end: Int,
    val text: String,
    val caret: Int,
    val continues: String? = null,
)

/** Where typed words go, and the formatting that ends right at the caret, inside out. */
internal data class MarkdownCaret(val location: Int, val held: List<MarkdownSpan>)

private val emphasis = listOf(Tool.Bold, Tool.Italic)
private val marks = emphasis + Tool.InlineCode
private val MarkdownSpan.isUnit get() = media || command == Tool.Link
private val MarkdownSpan.isInline get() = isUnit || command in marks

/**
 * New words join the formatting before them. They never join a link or a picture they only stand beside.
 */
internal fun RichMarkdown.caret(offset: Int): MarkdownCaret {
    val lower = offset.coerceAtMost(visible.size)
    val before = if (lower > 0) visible[lower - 1] + 1 else 0
    var edge = before
    val held = mutableListOf<MarkdownSpan>()
    while (true) {
        val span = spans.firstOrNull { it.isInline && it.contentEnd == edge && it.end > edge } ?: break
        edge = span.end
        held += span
    }
    val unit = held.indexOfLast { it.isUnit }
    if (unit >= 0) return MarkdownCaret(held[unit].end, held.drop(unit + 1))
    val endsCode = before > 0 && spans.any { it.command == Tool.CodeBlock && it.contentEnd == before }
    if (held.isNotEmpty() || endsCode) return MarkdownCaret(before, held)
    var next = sourceRange(TextRange(lower)).min
    // At the start of a line nothing stands before the words, so they join what follows.
    val starts = before == 0 || source[before - 1] == '\n'
    while (true) {
        val span = spans.firstOrNull {
            it.contentStart == next && it.start < next && it.start >= before &&
                (it.isEscape || it.isInline && !(starts && it.command in marks))
        } ?: break
        next = span.start
    }
    return MarkdownCaret(next, emptyList())
}

private val blocks = listOf(
    Tool.Heading2 to Regex("^#{1,2}[ \t]"),
    Tool.Heading3 to Regex("^#{3,6}[ \t]"),
    Tool.BulletList to Regex("^[-*+][ \t]"),
    Tool.NumberedList to Regex("""^\d+\.[ \t]"""),
    Tool.Quote to Regex("^>[ \t]"),
)

/** What the formatting buttons show for a selection. */
internal fun RichMarkdown.active(selection: TextRange): Set<Tool> {
    val place = if (selection.collapsed) caret(selection.min) else null
    val range = place?.let { TextRange(it.location) } ?: sourceRange(selection)
    val inline = place?.held.orEmpty() +
        spans.filter { it.contentStart <= range.min && it.contentEnd >= range.max }
    val tools = inline.filterNot { it.isLine }.mapNotNull { it.command }.toSet()
    if (Tool.CodeBlock in tools) return setOf(Tool.CodeBlock)
    val line = source.substring(source.lastIndexOf('\n', range.min - 1) + 1)
    return tools + blocks.filter { it.second.containsMatchIn(line) }.map { it.first }
}

/** Bold in italic and italic in bold would run their asterisks together. Underscores say the same there. */
internal fun RichMarkdown.delimiter(
    marker: String, start: Int, end: Int, removed: List<IntRange> = emptyList(),
): String {
    fun character(from: Int, step: Int): Char? {
        var offset = from
        while (removed.any { offset in it }) offset += step
        return source.getOrNull(offset)
    }
    val outside = listOfNotNull(character(start - 1, -1), character(end, 1))
    val inside = if (end > start) listOfNotNull(character(start, 1), character(end - 1, -1)) else emptyList()
    return delimiter(marker, outside, inside)
}

/** The marker that stands between these characters. Underscores cannot open or close against a letter. */
private fun delimiter(marker: String, outside: List<Char>, inside: List<Char> = emptyList()): String =
    if ('*' in outside + inside && outside.none(Char::isLetterOrDigit)) marker.replace('*', '_') else marker

/**
 * Keep the wrappers belonging to surviving text on either side of an edit. A visible selection can
 * cross a closing marker and the next run's opening marker.
 */
internal fun RichMarkdown.literalEdit(selection: TextRange, input: String, marker: String?): MarkdownEdit {
    if (selection.collapsed) return insertion(selection.min, input, marker)
    val range = sourceRange(selection)
    var lo = range.min
    var hi = range.max
    val closing = mutableListOf<MarkdownSpan>()
    val opening = mutableListOf<MarkdownSpan>()
    for (span in spans) {
        val start = span.contentStart
        val end = span.contentEnd
        if (span.isLine) continue
        when {
            range.min <= start && range.max >= end -> {
                lo = minOf(lo, span.start)
                hi = maxOf(hi, span.end)
            }
            range.min in (start + 1) until end && range.max >= end -> {
                hi = maxOf(hi, span.end)
                closing += span
            }
            range.min <= start && range.max in (start + 1) until end -> {
                lo = minOf(lo, span.start)
                opening += span
            }
        }
    }
    return codeEdit(lo, hi, input)
        ?: edit(lo, hi, input, marker.orEmpty(), left = closers(closing), right = openers(opening))
}

/** Emphasis cannot end in a space or run over a line end, so both stand outside it. */
private fun RichMarkdown.insertion(offset: Int, input: String, marker: String?): MarkdownEdit {
    val place = caret(offset)
    val start = place.location
    val blank = input.isBlank()
    val breaks = '\n' in input
    val last = place.held.lastOrNull()
    if (last == null) {
        val split = if (!breaks) emptyList() else spans.filter {
            it.command in emphasis && it.contentStart < start && it.contentEnd > start
        }
        return codeEdit(start, start, input) ?: edit(start, start, input, if (breaks) "" else marker.orEmpty(),
            left = closers(split), right = openers(split), continues = marker.takeIf { blank && !breaks })
    }
    val kinds = place.held.mapNotNull { it.command?.marker }
    // The command was switched off at the end of its words.
    if (marker != null && marker in kinds) return edit(last.end, last.end, input)
    if ((blank || breaks) && Tool.InlineCode.marker !in kinds) {
        return edit(last.end, last.end, input, continues = if (blank) marker ?: kinds.firstOrNull() else null)
    }
    codeEdit(start, start, input)?.let { return it }
    val core = input.trimEnd()
    if (core.length == input.length) return edit(start, start, input, marker.orEmpty())
    return edit(start, last.end, core, marker.orEmpty(),
        right = source.substring(start, last.end) + input.drop(core.length), caretAtEnd = true,
        continues = kinds.firstOrNull())
}

private fun RichMarkdown.closers(spans: List<MarkdownSpan>) =
    spans.sortedByDescending { it.start }.joinToString("") { source.substring(it.contentEnd, it.end) }

private fun RichMarkdown.openers(spans: List<MarkdownSpan>) =
    spans.sortedBy { it.start }.joinToString("") { source.substring(it.start, it.contentStart) }

private fun RichMarkdown.edit(
    start: Int, end: Int, input: String, marker: String = "", left: String = "", right: String = "",
    caretAtEnd: Boolean = false, continues: String? = null,
): MarkdownEdit {
    val before = source.substring(source.lastIndexOf('\n', start - 1) + 1, start) + left
    val after = right + source.substring(end).substringBefore('\n')
    val inLink = spans.any { it.isUnit && it.contentStart <= start && it.contentEnd >= end }
    val lead = input.takeWhile(Char::isWhitespace)
    val rest = input.drop(lead.length)
    val core = if (marker.isEmpty()) rest else rest.trimEnd()
    val spaces = rest.drop(core.length)
    val wraps = marker.isNotEmpty() && core.isNotEmpty() && '\n' !in core
    val isCode = wraps && marker == Tool.InlineCode.marker
    val wrap = when {
        !wraps -> ""
        isCode -> ticks(core, 1)
        else -> delimiter(marker, listOfNotNull((before + lead).lastOrNull(), (spaces + after).firstOrNull()))
    }
    val padding = if (core.startsWith('`') || core.endsWith('`')) " " else ""
    val words = left + lead + wrap + if (isCode) padding + core + padding
        else RichMarkdownEscape.words(core, before + lead + wrap, after, inLink)
    val closed = if (spaces.isEmpty()) "" else wrap + spaces
    val caret = start + words.length + closed.length + if (caretAtEnd) right.length else 0
    val text = words + (if (spaces.isEmpty()) wrap else closed) + right
    return settled(LiteralEdit(start, end, text, caret, if (spaces.isEmpty()) continues else marker))
}

/** Backticks that no run inside `content` can close. */
internal fun ticks(content: String, minimum: Int): String =
    "`".repeat(maxOf(minimum, Regex("`+").findAll(content).maxOfOrNull { it.value.length + 1 } ?: minimum))

/** Code keeps what is typed as it is. Backticks cannot be escaped inside it, so its delimiter widens. */
private fun RichMarkdown.codeEdit(start: Int, end: Int, input: String): MarkdownEdit? {
    val code = spans.firstOrNull {
        (it.command == Tool.InlineCode || it.command == Tool.CodeBlock) &&
            start >= it.contentStart && end <= it.contentEnd
    } ?: return null
    if ('`' !in input && !(code.command == Tool.InlineCode && '\n' in input)) {
        return MarkdownEdit(source.replaceRange(start, end, input), TextRange(start + input.length))
    }
    val from = start - code.contentStart
    val result = source.substring(code.contentStart, code.contentEnd).replaceRange(from, end - code.contentStart, input)
    val isBlock = code.command == Tool.CodeBlock || '\n' in result
    val fence = ticks(result, if (isBlock) 3 else 1)
    val padding = if (isBlock) "\n" else if (result.startsWith('`') || result.endsWith('`')) " " else ""
    val lead = fence + padding
    return MarkdownEdit(source.replaceRange(code.start, code.end, lead + result + padding + fence),
        TextRange(code.start + lead.length + from + input.length))
}

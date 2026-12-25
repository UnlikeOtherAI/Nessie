package works.nessie.ui

import androidx.compose.ui.text.TextRange
import works.nessie.ui.NessieRichTextCommand as Tool

private val block = Regex("""^(#{1,6}|>|[-*+]|\d+\.)[ \t]+([^\n]*)""")

private fun RichMarkdown.replacing(
    lo: Int, hi: Int, words: String, selection: TextRange = TextRange(lo + words.length),
) = MarkdownEdit(source.replaceRange(lo, hi, words), selection)

/**
 * Formatting commands on stored Markdown. Each works on the selected words and leaves the rest as it
 * stood. Null when the command has nothing to change, such as bold with no words selected.
 */
internal fun RichMarkdown.apply(command: Tool, selection: TextRange, href: String = ""): MarkdownEdit? {
    val range = sourceRange(selection)
    val existing = enclosing(command, range)
    val inner = existing?.let { source.substring(it.contentStart, it.contentEnd) }
    return when (command) {
        Tool.Link -> {
            if (href.isEmpty() && existing == null || href.isNotEmpty() && !isRichTextLink(href)) return null
            val caption = inner ?: source.substring(range.min, range.max).ifEmpty { href }
            val target = if (href.any { it == '(' || it == ')' }) "<$href>" else href
            val markup = if (href.isEmpty()) caption else "[$caption]($target)"
            replacing(existing?.start ?: range.min, existing?.end ?: range.max, markup)
        }
        Tool.Bold, Tool.Italic -> if (selection.collapsed) null else toggled(command, selection)
        Tool.InlineCode -> when {
            selection.collapsed -> null
            existing != null && inner != null -> {
                val words = RichMarkdownEscape.words(inner, "", "")
                replacing(existing.start, existing.end, words, TextRange(existing.start, existing.start + words.length))
            }
            else -> coded(selection)
        }
        Tool.CodeBlock -> if (existing != null && inner != null) {
            replacing(existing.start, existing.end, inner, TextRange(existing.start, existing.start + inner.length))
        } else lines(command, range)
        else -> lines(command, range)
    }
}

/** Nothing inside code is formatting, so the words go in as they are read. */
private fun RichMarkdown.coded(selection: TextRange): MarkdownEdit? {
    val words = visible.subList(selection.min, minOf(selection.max, visible.size)).map { source[it] }.joinToString("")
    val core = words.trim()
    if (core.isEmpty() || '\n' in core) return null
    val start = selection.min + words.indexOf(core)
    val edit = literalEdit(TextRange(start, start + core.length), core, Tool.InlineCode.marker)
    val end = edit.selection.end - if (core.startsWith('`') || core.endsWith('`')) 1 else 0
    return MarkdownEdit(edit.source, TextRange(end - core.length, end))
}

private data class Insertion(val start: Int, val end: Int, val text: String)

private fun RichMarkdown.shown(span: MarkdownSpan): IntRange =
    displayOffset(span.contentStart) until displayOffset(span.contentEnd)

private fun IntRange.holds(other: IntRange) = first <= other.first && other.last <= last

/**
 * Bold or italic for exactly the selected words. When all of them have it they lose it, and what
 * stands around them in the same run keeps it.
 */
private fun RichMarkdown.toggled(command: Tool, selection: TextRange): MarkdownEdit? {
    val chosen = selection.min until minOf(selection.max, visible.size)
    if (chosen.isEmpty()) return null
    val touched = spans.filter {
        it.command == command && shown(it).last >= chosen.first - 1 && shown(it).first <= chosen.last + 1
    }
    val formatted = touched.map { shown(it) }
    fun has(index: Int) = formatted.any { index in it }
    val adds = !chosen.all { has(it) || source[visible[it]].isWhitespace() }
    val first = minOf(chosen.first, formatted.minOfOrNull { it.first } ?: chosen.first)
    val last = maxOf(chosen.last, formatted.maxOfOrNull { it.last } ?: chosen.last)
    val runs = mutableListOf<IntRange>()
    for (index in first..last) {
        if (source[visible[index]] == '\n' || !(if (index in chosen) adds else has(index))) continue
        val run = runs.lastOrNull()
        if (run != null && run.last == index - 1) runs[runs.lastIndex] = run.first..index else runs += index..index
    }
    val edits = touched.flatMap {
        listOf(Insertion(it.start, it.contentStart, ""), Insertion(it.contentEnd, it.end, ""))
    }.toMutableList()
    val removed = edits.map { it.start until it.end }
    for (piece in runs.flatMap { pieces(it, command) }) {
        val range = wrapped(piece, command)
        val marker = delimiter(command.marker.orEmpty(), range.min, range.max, removed)
        edits += Insertion(range.min, range.min, marker)
        edits += Insertion(range.max, range.max, marker)
    }
    return rewritten(edits, visible[chosen.first], visible[chosen.last] + 1)
}

/**
 * Formats nest and never cross, so a run is cut where another format begins or ends inside it.
 * No piece begins or ends with a space, and none lies inside code or the words of a picture.
 */
private fun RichMarkdown.pieces(run: IntRange, command: Tool): List<IntRange> {
    val others = spans.filter { it.command != command && !it.isEscape && !it.isLine }
    val cuts = others.map { shown(it) }
        .filter { it.first <= run.last && run.first <= it.last && !run.holds(it) && !it.holds(run) }
        .flatMap { listOf(it.first, it.last + 1) }
        .filter { it > run.first && it <= run.last }
    val whole = others.filter { it.media || it.command == Tool.InlineCode || it.command == Tool.CodeBlock }
        .map { shown(it) }
    return (cuts + run.first + (run.last + 1)).distinct().sorted().zipWithNext().mapNotNull { (from, to) ->
        val start = (from until to).firstOrNull { !source[visible[it]].isWhitespace() } ?: return@mapNotNull null
        val end = (from until to).last { !source[visible[it]].isWhitespace() }
        (start..end).takeUnless { piece -> whole.any { it != piece && it.holds(piece) } }
    }
}

/** The stored text of a piece with the delimiters of every format that lies inside it. */
private fun RichMarkdown.wrapped(piece: IntRange, command: Tool): TextRange {
    var start = visible[piece.first]
    var end = visible[piece.last] + 1
    for (span in spans) {
        val range = shown(span)
        val isSame = range == piece && (span.command == Tool.Bold || span.command == Tool.Italic)
        if (span.command == command || span.isLine || isSame || range.isEmpty() || !piece.holds(range)) continue
        if (range.first == piece.first) start = minOf(start, span.start)
        if (range.last == piece.last) end = maxOf(end, span.end)
    }
    return TextRange(start, end)
}

private fun RichMarkdown.rewritten(edits: List<Insertion>, lower: Int, upper: Int): MarkdownEdit {
    // A closing marker stands before what opens at the same place, and both before what is removed there.
    val ordered = edits.sortedWith(compareBy({ it.start }, { it.end - it.start }))
    val result = StringBuilder(source)
    var start = lower
    var end = upper
    for (edit in ordered.asReversed()) result.replace(edit.start, edit.end, edit.text)
    for (edit in ordered) {
        val change = edit.text.length - (edit.end - edit.start)
        if (edit.start <= lower) start += change
        if (edit.start < upper) end += change
    }
    return MarkdownEdit(result.toString(), TextRange(start, maxOf(start, end)))
}

private fun RichMarkdown.lines(command: Tool, range: TextRange): MarkdownEdit {
    val lo = source.lastIndexOf('\n', range.min - 1) + 1
    val hi = source.indexOf('\n', maxOf(range.min, range.max - 1)).takeIf { it >= 0 } ?: source.length
    val lines = source.substring(lo, hi).split('\n')
    if (command == Tool.CodeBlock) {
        val content = lines.joinToString("\n")
        val fence = ticks(content, 3)
        return replacing(lo, hi, "$fence\n$content\n$fence", TextRange(lo + fence.length + 1 + content.length))
    }
    val prefix: (Int) -> String = when (command) {
        Tool.Heading2 -> { _ -> "## " }
        Tool.Heading3 -> { _ -> "### " }
        Tool.Quote -> { _ -> "> " }
        Tool.NumberedList -> { i -> "${i + 1}. " }
        else -> { _ -> "- " }
    }
    val remove = lines.all {
        val current = block.find(it)?.groupValues?.get(1)
        when (command) {
            Tool.BulletList -> current in listOf("-", "*", "+")
            Tool.NumberedList -> current?.endsWith(".") == true
            else -> current == prefix(0).trimEnd()
        }
    }
    val result = lines.mapIndexed { i, line ->
        val bare = block.find(line)?.groupValues?.get(2) ?: line
        if (remove) bare else prefix(i) + bare
    }.joinToString("\n")
    return replacing(lo, hi, result)
}

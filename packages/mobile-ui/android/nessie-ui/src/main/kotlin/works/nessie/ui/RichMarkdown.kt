package works.nessie.ui

import androidx.compose.ui.text.TextRange
import java.net.URI

/** `icon` draws the command. The headings have none and are written out as `title`. */
enum class NessieRichTextCommand(
    internal val icon: NessieIconName?,
    internal val marker: String? = null,
    internal val title: String = "",
) {
    Bold(NessieIconName.Bold, "**"),
    Italic(NessieIconName.Italic, "*"),
    Heading2(null, title = "H2"),
    Heading3(null, title = "H3"),
    BulletList(NessieIconName.List),
    NumberedList(NessieIconName.NumberedList),
    Quote(NessieIconName.Quote),
    InlineCode(NessieIconName.Code, "`"),
    CodeBlock(NessieIconName.CodeBlock),
    Link(NessieIconName.Link),
    Underline(NessieIconName.Underline),
    Strike(NessieIconName.Strikethrough),
    AlignLeft(NessieIconName.AlignLeft),
    AlignCenter(NessieIconName.AlignCenter),
    AlignRight(NessieIconName.AlignRight),
    LinkRemove(NessieIconName.LinkRemove),
}

internal data class MarkdownSpan(
    val command: NessieRichTextCommand?,
    val start: Int,
    val end: Int,
    val contentStart: Int,
    val contentEnd: Int,
    val media: Boolean = false,
)

internal data class MarkdownEdit(val source: String, val selection: TextRange)

/** Source offsets are UTF-16, like Compose selection offsets and the stored Markdown. */
internal class RichMarkdown(val source: String) {
    private val hidden = BooleanArray(source.length)
    private val rendered = source.toCharArray()
    private val verbatim = BooleanArray(source.length)
    val spans = mutableListOf<MarkdownSpan>()
    private val visible: List<Int>
    val text: String

    init {
        parse(fenced, NessieRichTextCommand.CodeBlock, 2, exclusive = true)
        parse(code, NessieRichTextCommand.InlineCode, 2, exclusive = true)
        val codeOffsets = verbatim.copyOf()
        parse(video, NessieRichTextCommand.Link, 1, exclusive = true, media = true)
        parse(image, NessieRichTextCommand.Link, 1, exclusive = true, media = true)
        parse(link, NessieRichTextCommand.Link, 1, exclusive = true)
        for (match in block.findAll(source)) {
            val start = match.range.first
            if (verbatim[start]) continue
            val prefix = match.groupValues[1]
            val command = when {
                prefix.startsWith("#") -> if (prefix.length < 3) NessieRichTextCommand.Heading2
                    else NessieRichTextCommand.Heading3
                prefix == ">" -> NessieRichTextCommand.Quote
                prefix.endsWith(".") -> NessieRichTextCommand.NumberedList
                else -> NessieRichTextCommand.BulletList
            }
            val content = match.groups[2] ?: continue
            if (prefix.startsWith("#")) hidden.fill(true, start, content.range.first)
            if (prefix == ">") rendered[start] = '▎'
            if (command == NessieRichTextCommand.BulletList) rendered[start] = '•'
            spans += MarkdownSpan(command, start, match.range.last + 1, content.range.first, content.range.last + 1)
        }
        parse(bold, NessieRichTextCommand.Bold, 2)
        parse(italic, NessieRichTextCommand.Italic, 2)
        parse(underscore, NessieRichTextCommand.Italic, 2)
        for (match in escape.findAll(source)) {
            val start = match.range.first
            if (codeOffsets[start] || hidden[start]) continue
            hidden[start] = true
            spans += MarkdownSpan(null, start, start + 2, start + 1, start + 2)
        }
        visible = source.indices.filterNot { hidden[it] }
        text = buildString { visible.forEach { append(rendered[it]) } }
    }

    private fun parse(
        pattern: Regex,
        command: NessieRichTextCommand,
        group: Int,
        exclusive: Boolean = false,
        media: Boolean = false,
    ) {
        for (match in pattern.findAll(source)) {
            val start = match.range.first
            if (verbatim[start] || hidden[start]) continue
            val end = match.range.last + 1
            val inner = match.groups[group] ?: continue
            val lo = inner.range.first
            val hi = inner.range.last + 1
            hidden.fill(true, start, lo)
            hidden.fill(true, hi, end)
            if (exclusive) verbatim.fill(true, start, end)
            spans += MarkdownSpan(if (media) null else command, start, end, lo, hi, media)
        }
    }

    fun displayOffset(offset: Int): Int {
        val index = visible.binarySearch(offset)
        return if (index < 0) -index - 1 else index
    }

    fun sourceRange(selection: TextRange): TextRange {
        val lo = visible.getOrNull(selection.min) ?: visible.lastOrNull()?.plus(1) ?: source.length
        val hi = if (selection.collapsed) lo else visible.getOrNull(selection.max - 1)?.plus(1) ?: lo
        return TextRange(lo, hi)
    }

    private fun enclosing(command: NessieRichTextCommand, range: TextRange) =
        spans.firstOrNull { it.command == command && it.contentStart <= range.min && it.contentEnd >= range.max }

    fun linkDestination(selection: TextRange): String =
        enclosing(NessieRichTextCommand.Link, sourceRange(selection))?.let {
            source.substring(it.contentEnd + 2, it.end - 1).removeSurrounding("<", ">")
        }.orEmpty()

    private fun replace(lo: Int, hi: Int, words: String, selection: TextRange = TextRange(lo + words.length)) =
        MarkdownEdit(source.replaceRange(lo, hi, words), selection)

    fun apply(command: NessieRichTextCommand, selection: TextRange, href: String = ""): MarkdownEdit? {
        val range = sourceRange(selection)
        val existing = enclosing(command, range)
        val selected = source.substring(range.min, range.max)
        if (command == NessieRichTextCommand.Link) {
            if (href.isEmpty() && existing == null || href.isNotEmpty() && !isRichTextLink(href)) return null
            val caption = existing?.let { source.substring(it.contentStart, it.contentEnd) }
                ?: selected.ifEmpty { href }
            val target = if (href.any { it == '(' || it == ')' }) "<$href>" else href
            val markup = if (href.isEmpty()) caption else "[$caption]($target)"
            return replace(existing?.start ?: range.min, existing?.end ?: range.max, markup)
        }
        if (existing != null && (command.marker != null || command == NessieRichTextCommand.CodeBlock)) {
            val inner = source.substring(existing.contentStart, existing.contentEnd)
            val contentSelection = TextRange(existing.start, existing.start + inner.length)
            return replace(existing.start, existing.end, inner, contentSelection)
        }
        command.marker?.let { marker ->
            if (selected.isEmpty()) return null
            val lo = range.min + marker.length
            return replace(range.min, range.max, marker + selected + marker, TextRange(lo, lo + selected.length))
        }
        val lo = source.lastIndexOf('\n', range.min - 1) + 1
        val hi = source.indexOf('\n', maxOf(range.min, range.max - 1)).takeIf { it >= 0 } ?: source.length
        val lines = source.substring(lo, hi).split('\n')
        if (command == NessieRichTextCommand.CodeBlock) {
            val content = lines.joinToString("\n")
            val fence = delimiter(content, 3)
            return replace(lo, hi, "$fence\n$content\n$fence", TextRange(lo + fence.length + 1 + content.length))
        }
        val prefix: (Int) -> String = when (command) {
            NessieRichTextCommand.Heading2 -> { _ -> "## " }
            NessieRichTextCommand.Heading3 -> { _ -> "### " }
            NessieRichTextCommand.Quote -> { _ -> "> " }
            NessieRichTextCommand.NumberedList -> { i -> "${i + 1}. " }
            else -> { _ -> "- " }
        }
        val remove = lines.all {
            val current = block.find(it)?.groupValues?.get(1)
            when (command) {
                NessieRichTextCommand.BulletList -> current in listOf("-", "*", "+")
                NessieRichTextCommand.NumberedList -> current?.endsWith(".") == true
                else -> current == prefix(0).trimEnd()
            }
        }
        val result = lines.mapIndexed { i, line ->
            val bare = block.find(line)?.groupValues?.get(2) ?: line
            if (remove) bare else prefix(i) + bare
        }.joinToString("\n")
        return replace(lo, hi, result)
    }

    fun literalEdit(selection: TextRange, input: String, marker: String?): MarkdownEdit {
        val range = sourceRange(selection)
        var lo = range.min
        var hi = range.max
        val closing = mutableListOf<MarkdownSpan>()
        val opening = mutableListOf<MarkdownSpan>()
        if (!range.collapsed) for (span in spans) {
            val start = span.contentStart
            val end = span.contentEnd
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
        val left = closing.sortedByDescending { it.start }.joinToString("") { source.substring(it.contentEnd, it.end) }
        val right = opening.sortedBy { it.start }.joinToString("") { source.substring(it.start, it.contentStart) }
        val heldCode = spans.firstOrNull {
            it.command in listOf(NessieRichTextCommand.InlineCode, NessieRichTextCommand.CodeBlock) &&
                lo >= it.contentStart && hi <= it.contentEnd
        }
        val needsFence = '`' in input || '\n' in input && heldCode?.command == NessieRichTextCommand.InlineCode
        if (heldCode != null && needsFence) {
            val original = source.substring(heldCode.contentStart, heldCode.contentEnd)
            val from = lo - heldCode.contentStart
            val result = original.replaceRange(from, hi - heldCode.contentStart, input)
            val isBlock = heldCode.command == NessieRichTextCommand.CodeBlock || '\n' in result
            val fence = delimiter(result, if (isBlock) 3 else 1)
            val padding = if (isBlock) "\n" else if (result.startsWith('`') || result.endsWith('`')) " " else ""
            val lead = fence + padding
            return replace(heldCode.start, heldCode.end, lead + result + padding + fence,
                TextRange(heldCode.start + lead.length + from + input.length))
        }
        val words = if (heldCode != null) input else buildString {
            var previous = source.getOrNull(lo - 1)
            for (char in input) {
                if (char in "\\*`[]!#>+-.|~<" || char == '_' && previous?.isLetterOrDigit() != true) append('\\')
                append(char)
                previous = char
            }
        }
        val wrap = if (input.isEmpty()) "" else marker.orEmpty()
        val prefix = left + wrap + words
        return replace(lo, hi, prefix + wrap + right, TextRange(lo + prefix.length))
    }

    private companion object {
        val fenced = Regex("""(?ms)^(`{3,})[^\n]*\n(.*?)\n\1[ \t]*(?=\n|$)""")
        val code = Regex("""(?<![\\`])(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)""")
        const val label = """((?:\\.|[^\]\\\n])+)"""
        const val destination = """(?:<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)"""
        val image = Regex("""(?<!\\)!\[$label\]\($destination\)""")
        val video = Regex("""(?<!\\)\[!\[$label\]\($destination\)\]\($destination\)""")
        val link = Regex("""(?<!\\)\[$label\]\($destination\)""")
        val block = Regex("""(?m)^(#{1,6}|>|[-*+]|\d+\.)[ \t]+([^\n]*)""")
        val bold = Regex("""(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)(?<!\\)\1""")
        val italic = Regex("""(?<![\\*])(\*)(?!\*)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\*)""")
        val underscore = Regex("""(?<![\w\\])(_)(?!_)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\w)""")
        val escape = Regex("""\\([!-/:-@\x5B-\x60{-~])""")
        fun delimiter(content: String, minimum: Int) =
            "`".repeat(maxOf(minimum, Regex("`+").findAll(content).maxOfOrNull { it.value.length + 1 } ?: minimum))
    }
}

private val documentLink = Regex(
    "/documents/(?:[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}/?){2}",
)

internal fun isRichTextLink(value: String): Boolean {
    if (value.any { it.isWhitespace() || it in "\\<>" }) return false
    if (value.startsWith("/")) return documentLink.matches(value) &&
        !value.endsWith("/") && value.count { it == '/' } == 3
    val uri = runCatching { URI(value) }.getOrNull() ?: return false
    return when (uri.scheme?.lowercase()) {
        "http", "https" -> !uri.host.isNullOrEmpty() && uri.userInfo == null
        "tel", "mailto" -> !uri.rawSchemeSpecificPart.isNullOrEmpty()
        else -> false
    }
}

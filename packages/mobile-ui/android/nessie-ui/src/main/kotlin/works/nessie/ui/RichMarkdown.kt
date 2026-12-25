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
) {
    val isEscape: Boolean get() = command == null && !media

    /** A heading, a quote or a list item: it belongs to its line, not to the words that are chosen in it. */
    val isLine: Boolean get() = command in lineCommands
}

private val lineCommands = setOf(
    NessieRichTextCommand.Heading2, NessieRichTextCommand.Heading3, NessieRichTextCommand.BulletList,
    NessieRichTextCommand.NumberedList, NessieRichTextCommand.Quote,
)

/** `continues` is the marker the next word still takes: a space typed after bold words stands outside them. */
internal data class MarkdownEdit(val source: String, val selection: TextRange, val continues: String? = null)

/** Source offsets are UTF-16, like Compose selection offsets and the stored Markdown. */
internal class RichMarkdown(val source: String) {
    private val hidden = BooleanArray(source.length)
    private val rendered = source.toCharArray()
    private val verbatim = BooleanArray(source.length)
    val spans = mutableListOf<MarkdownSpan>()
    val visible: List<Int>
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
        // The underscores of a web address belong to it.
        val addresses = address.findAll(source).map { it.range }.toList()
        parse(bold, NessieRichTextCommand.Bold, 2, addresses)
        parse(italic, NessieRichTextCommand.Italic, 2)
        parse(underscore, NessieRichTextCommand.Italic, 2, addresses)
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
        addresses: List<IntRange> = emptyList(),
        exclusive: Boolean = false,
        media: Boolean = false,
    ) {
        for (match in pattern.findAll(source)) {
            val start = match.range.first
            if (verbatim[start] || hidden[start]) continue
            if (source[start] == '_' && addresses.any { start in it }) continue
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
        val escape = if (selection.collapsed) null else spans.firstOrNull { it.isEscape && it.contentStart == lo }
        return TextRange(escape?.start ?: lo, hi)
    }

    fun enclosing(command: NessieRichTextCommand, range: TextRange): MarkdownSpan? =
        spans.firstOrNull { it.command == command && it.contentStart <= range.min && it.contentEnd >= range.max }

    fun linkDestination(selection: TextRange): String =
        enclosing(NessieRichTextCommand.Link, sourceRange(selection))?.let(::address).orEmpty()

    private fun address(link: MarkdownSpan) =
        source.substring(link.contentEnd + 2, link.end - 1).removeSurrounding("<", ">")

    /**
     * The words as a field or an email without formatting shows them. Escapes and delimiters are gone,
     * so typed text comes back exactly as it was typed. A link keeps its address behind its words.
     * A picture and a link to a document have no words to stand for them and stay as they are stored.
     */
    fun plainText(): String {
        val dropped = BooleanArray(source.length) { true }
        for (offset in visible) dropped[offset] = false
        val addresses = mutableMapOf<Int, String>()
        for (span in spans) {
            if (isWordless(span)) dropped.fill(false, span.start, span.end)
            else if (span.command == NessieRichTextCommand.Link) {
                val shown = address(span).removePrefix("mailto:")
                val words = source.substring(span.contentStart, span.contentEnd)
                if (words != shown) addresses[span.contentEnd] = " ($shown)"
            }
        }
        return buildString {
            source.forEachIndexed { offset, char ->
                addresses[offset]?.let(::append)
                if (!dropped[offset]) append(char)
            }
        }
    }

    /** Pictures, videos and links to documents. */
    private fun isWordless(span: MarkdownSpan) =
        span.media || span.command == NessieRichTextCommand.Link && address(span).startsWith("/")

    /** This text taken as words without formatting, stored so that it reads exactly as it is. */
    fun escaped(): String {
        val result = StringBuilder()
        var start = 0
        fun add(end: Int) {
            val line = result.substring(result.lastIndexOf("\n") + 1)
            result.append(RichMarkdownEscape.words(source.substring(start, end), line, ""))
        }
        for (span in spans.filter(::isWordless).sortedBy { it.start }) {
            if (span.start < start) continue
            add(span.start)
            result.append(source, span.start, span.end)
            start = span.end
        }
        add(source.length)
        return result.split('\n').joinToString("\n") { line ->
            RichMarkdownEscape.marker(line)?.let { line.replaceRange(it, it, "\\") } ?: line
        }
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
        val italic = Regex("""(?<![\\*])(\*)(?!\*)(?=\S)((?:\\.|[^*\\\n]|\*\*(?=\S).+?(?<=\S)\*\*)+?)(?<=\S)\1(?!\*)""")
        val address = Regex("""(?:https?://|www\.)[^\s<>*`]+""")
        val underscore = Regex("""(?<![\w\\])(_)(?!_)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\w)""")
        val escape = Regex("""\\([!-/:-@\x5B-\x60{-~])""")
    }
}

/** The words of stored Markdown for a field or an email that carries no formatting. */
fun nessiePlainText(markdown: String): String = RichMarkdown(markdown).plainText()

/**
 * The other way round: words that carry no formatting, stored so that they read exactly as they are.
 * Pictures and links to documents stay what they are.
 */
fun nessieMarkdown(plainText: String): String = RichMarkdown(plainText).escaped()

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

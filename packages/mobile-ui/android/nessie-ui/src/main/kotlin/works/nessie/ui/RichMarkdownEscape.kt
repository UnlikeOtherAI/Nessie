package works.nessie.ui

import androidx.compose.ui.text.TextRange

private val openUnderscore = Regex("""(?<![\p{L}\p{N}_\\])_(?=\S)""")
private val definition = Regex("""^[ \t]*\[""")
private val entity = Regex("""&(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)$""")
private val lead = Regex(
    """^[ \t]*(?:\d{1,9}(?=[.)](?:[ \t]|$))|""" +
        """(?=#{1,6}(?:[ \t]|$)|>|[-*+](?:[ \t]|$)|-{2,}[ \t]*$|=+[ \t]*$|\|))""",
)
private val containers = Regex("""^(?:[ \t]*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]))+[ \t]*""")
private val releasable = Regex("""^[ \t]*(?:\\[-+#=]|\d{1,9}\\[.)])$""")

/**
 * Typed text stays the text that was typed. A character gets a backslash only where Markdown would
 * otherwise read it as formatting: "Hello." and "e-mail" are stored as they are, "- item" is not.
 * `RichMarkdownEscape.swift` and `rich-markdown-escape.ts` hold the same rule.
 */
internal object RichMarkdownEscape {
    /**
     * `before` and `after` are the stored text on the same line around the place that is typed into.
     * Inside the words of a link both square brackets would end or break it.
     */
    fun words(input: String, before: String, after: String, inLink: Boolean = false): String {
        val line = StringBuilder(before)
        return buildString {
            input.forEachIndexed { index, char ->
                val next = input.getOrNull(index + 1) ?: after.firstOrNull()
                if (isFormatting(char, line, next, index + 1 < input.length, inLink)) {
                    append('\\')
                    line.append('\\')
                }
                append(char)
                if (char == '\n') line.clear() else line.append(char)
            }
        }
    }

    private fun isFormatting(
        char: Char, line: CharSequence, next: Char?, isTyped: Boolean, inLink: Boolean,
    ): Boolean {
        val previous = line.lastOrNull()
        return when (char) {
            '\\', '*', '`' -> true
            // Inside a word it is only a character: first_name. After one it can still close an open one.
            '_' -> !isAddress(line) && (previous?.isLetterOrDigit() != true || openUnderscore.containsMatchIn(line))
            '~' -> !isAddress(line) && (previous == '~' || next == '~')
            '[' -> inLink
            ']' -> inLink || next == '(' || next == '[' || next == ':'
            '(' -> previous == ']'
            ':' -> previous == ']' && definition.containsMatchIn(line)
            '!' -> next == '['
            // The next character may still be typed, so an open bracket is trusted only inside a paste.
            '<' -> !(isTyped && next?.isWhitespace() == true)
            ';' -> !isAddress(line) && entity.containsMatchIn(line)
            else -> false
        }
    }

    /** A web address is linked as a whole. A backslash inside it would cut the link short. */
    private fun isAddress(line: CharSequence): Boolean {
        val word = line.substring(line.indexOfLast(Char::isWhitespace) + 1)
        return "://" in word || word.startsWith("www.")
    }

    /**
     * Where a backslash turns the line back into plain text, when it would read as a heading, a quote,
     * a list, a rule or a table.
     */
    fun marker(line: String): Int? = lead.find(line)?.value?.length

    /** The length of the list and quote markers that come before what is edited. */
    fun container(before: String): Int = containers.find(before)?.value?.length ?: 0

    /** "-" alone is a list, "-5" is not: the backslash the first character needed goes when the second one comes. */
    fun isReleasable(before: String): Boolean = releasable.containsMatchIn(before)
}

/**
 * Markdown also reads what a line begins with. The lines an edit made or changed are looked at as a
 * whole, so "1." is escaped at the moment it starts a list and "3.50" never is. A list, a quote or a
 * heading that already stood before the edit stays one.
 */
internal fun RichMarkdown.settled(edit: LiteralEdit): MarkdownEdit {
    val first = source.lastIndexOf('\n', edit.start - 1) + 1
    val last = source.lastIndexOf('\n', edit.end - 1) + 1
    val end = source.indexOf('\n', edit.end).let { if (it < 0) source.length else it }
    val before = source.substring(first, edit.start)
    val after = source.substring(edit.end, end)
    var caret = edit.caret - first
    var offset = 0
    val lines = (before + edit.text + after).split('\n')
    val settled = lines.mapIndexed { index, typed ->
        var line = typed
        val skipped = if (index == 0) RichMarkdownEscape.container(before) else 0
        val head = if (index == 0) before.drop(skipped) else ""
        if (index == 0 && RichMarkdownEscape.isReleasable(head)) {
            val bare = line.removeRange(before.length - 2, before.length - 1)
            if (RichMarkdownEscape.marker(bare.drop(skipped)) == null) {
                line = bare
                caret--
            }
        }
        val stood = index == 0 && RichMarkdownEscape
            .marker(source.substring(first).substringBefore('\n').drop(skipped))?.let { it < head.length } == true
        val follows = index == lines.lastIndex && line.dropLast(after.length).isBlank() &&
            RichMarkdownEscape.marker(source.substring(last, end))?.let { last + it >= edit.end } == true
        val place = if (stood || follows) null else RichMarkdownEscape.marker(line.drop(skipped))
        if (place != null) {
            line = line.replaceRange(skipped + place, skipped + place, "\\")
            if (offset + skipped + place < caret) caret++
        }
        offset += line.length + 1
        line
    }
    return MarkdownEdit(source.replaceRange(first, end, settled.joinToString("\n")),
        TextRange(first + caret), edit.continues)
}

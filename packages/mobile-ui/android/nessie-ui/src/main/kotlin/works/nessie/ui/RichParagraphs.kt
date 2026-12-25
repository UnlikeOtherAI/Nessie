package works.nessie.ui

import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import works.nessie.ui.NessieRichTextCommand as Tool

data class NessieParagraph(val runs: List<NessieRichRun>, val alignment: TextAlign? = null)

/**
 * The product owns the wire format. Formatted clipboard data never enters the document. `completeLink` makes a whole
 * address of what a person typed ("acme.com"), and gives null for what cannot be one.
 */
class NessieParagraphFormat(
    private val decode: (String) -> List<NessieParagraph>,
    internal val encode: (List<NessieParagraph>) -> String,
    internal val completeLink: (String) -> String? = { it },
) {
    internal fun read(source: String): RichDocument {
        val text = StringBuilder()
        val marks = mutableListOf<Mark>()
        var last = Mark()
        decode(source).forEachIndexed { i, paragraph ->
            if (i > 0) {
                text.append('\n')
                marks.add(last)
            }
            last = Mark(align = paragraph.alignment)
            for (run in paragraph.runs) {
                val mark = Mark(run.copy(text = ""), paragraph.alignment)
                text.append(run.text)
                repeat(run.text.length) { marks.add(mark) }
            }
        }
        marks.add(last)
        return ParagraphDocument(this, text.toString(), marks, source)
    }
}

private data class Mark(val run: NessieRichRun = NessieRichRun(""), val align: TextAlign? = null)

private val prefix = Regex("""^(?:• |❯ |\d+\. )""")
private val inline = setOf(Tool.Bold, Tool.Italic, Tool.Underline, Tool.Strike)
private val alignment = mapOf(Tool.AlignLeft to TextAlign.Left, Tool.AlignCenter to TextAlign.Center,
    Tool.AlignRight to TextAlign.Right)
private val toolbar = inline.toList() + listOf(Tool.Quote, Tool.BulletList, Tool.NumberedList) +
    alignment.keys + listOf(Tool.Link, Tool.LinkRemove)

private fun NessieRichRun.has(tool: Tool) = when (tool) {
    Tool.Bold -> bold
    Tool.Italic -> italic
    Tool.Strike -> strike
    Tool.Underline -> underline
    Tool.Link -> target != null
    else -> false
}

private fun NessieRichRun.toggle(tool: Tool, enabled: Boolean) = when (tool) {
    Tool.Bold -> copy(bold = enabled)
    Tool.Italic -> copy(italic = enabled)
    Tool.Strike -> copy(strike = enabled)
    Tool.Underline -> copy(underline = enabled)
    else -> this
}

/** Each UTF-16 offset carries a shared mark. A sentinel retains alignment on an empty last line. */
private class ParagraphDocument(
    private val format: NessieParagraphFormat,
    override val text: String,
    private val marks: List<Mark>,
    original: String? = null,
) : RichDocument {
    override val commands = toolbar
    override val source by lazy { original ?: format.encode(paragraphs()) }

    private fun paragraphs(): List<NessieParagraph> = buildList {
        var start = 0
        while (start <= text.length) {
            val end = text.indexOf('\n', start).takeIf { it >= 0 } ?: text.length
            val runs = mutableListOf<NessieRichRun>()
            var pos = start
            while (pos < end) {
                val mark = marks[pos]
                val from = pos++
                while (pos < end && marks[pos] == mark) pos++
                runs.add(mark.run.copy(text = text.substring(from, pos)))
            }
            add(NessieParagraph(runs, marks[start].align))
            start = end + 1
        }
    }

    override fun styled(palette: NessiePalette) = buildAnnotatedString {
        append(text)
        var at = 0
        for (line in paragraphs()) {
            val start = at
            for (run in line.runs) {
                val style = SpanStyle(
                    color = if (run.target != null) palette.link else palette.ink,
                    fontWeight = if (run.bold) FontWeight.Bold else null,
                    fontStyle = if (run.italic) FontStyle.Italic else null,
                    textDecoration = if (run.target != null) run.copy(underline = true).decoration() else run.decoration(),
                )
                addStyle(style, at, at + run.text.length)
                at += run.text.length
            }
            line.alignment?.let { addStyle(ParagraphStyle(textAlign = it), start, minOf(at + 1, text.length)) }
            at++
        }
    }

    override fun validLink(value: String) = address(value) != null
    private fun address(typed: String): String? =
        format.completeLink(typed)?.takeIf { !it.startsWith("/") && isRichTextLink(it) }

    override fun linkDestination(selection: TextRange): String {
        val href = marks[selection.min].run.target ?: return ""
        return if ((selection.min until selection.max).all { marks[it].run.target == href }) href else ""
    }

    private fun change(next: List<Mark>, selection: TextRange, value: String = text) =
        RichChange(ParagraphDocument(format, value, next), selection)

    private fun atCursor(selection: TextRange): Mark {
        val start = selection.min
        return if (selection.collapsed && start > 0 && text[start - 1] != '\n') marks[start - 1] else marks[start]
    }

    override fun active(command: Tool, selection: TextRange): Boolean = when {
        command in alignment -> marks[selection.min].align == alignment[command]
        selection.collapsed -> atCursor(selection).run.has(command)
        else -> (selection.min until selection.max).all { marks[it].run.has(command) }
    }

    override fun type(selection: TextRange, input: String, pending: Tool?): RichChange {
        val mark = atCursor(selection)
        val inserted = if (pending == null) mark else mark.copy(run = mark.run.toggle(pending, !mark.run.has(pending)))
        val next = marks.take(selection.min) + List(input.length) { inserted } + marks.drop(selection.max)
        return change(next, TextRange(selection.min + input.length), text.replaceRange(selection.min, selection.max, input))
    }

    override fun apply(command: Tool, selection: TextRange, href: String): RichChange? {
        var lo = selection.min
        var hi = selection.max
        val next = marks.toMutableList()
        if (command in inline) {
            if (selection.collapsed) return null
            val add = !active(command, selection)
            for (i in lo until hi) next[i] = marks[i].copy(run = marks[i].run.toggle(command, add))
            return change(next, selection)
        }
        if (command == Tool.Link || command == Tool.LinkRemove) {
            val target = if (href.isEmpty()) null else address(href) ?: return null
            if (selection.collapsed) {
                val existing = marks[lo].run.target
                if (existing == null) {
                    if (target == null) return null
                    next.addAll(lo, List(target.length) { marks[lo].copy(run = marks[lo].run.copy(target = target)) })
                    return change(next, TextRange(lo + target.length), text.replaceRange(lo, hi, target))
                }
                while (lo > 0 && marks[lo - 1].run.target == existing) lo--
                while (hi < text.length && marks[hi].run.target == existing) hi++
            }
            for (i in lo until hi) next[i] = marks[i].copy(run = marks[i].run.copy(target = target))
            return change(next, selection)
        }

        lo = text.lastIndexOf('\n', lo - 1) + 1
        hi = text.indexOf('\n', maxOf(selection.min, hi - 1)).takeIf { it >= 0 } ?: text.length
        alignment[command]?.let { align ->
            for (i in lo..hi) next[i] = marks[i].copy(align = align)
            return change(next, selection)
        }
        val lines = text.substring(lo, hi).split('\n')
        val old = lines.map { prefix.find(it)?.value.orEmpty() }
        val remove = old.all { when (command) {
            Tool.Quote -> it == "❯ "
            Tool.NumberedList -> it.endsWith(". ")
            else -> it == "• "
        } }
        val result = StringBuilder()
        val replacement = mutableListOf<Mark>()
        var pos = lo
        lines.forEachIndexed { i, line ->
            if (i > 0) {
                result.append('\n')
                replacement.add(marks[pos++])
            }
            val marker = when {
                remove -> ""
                command == Tool.Quote -> "❯ "
                command == Tool.NumberedList -> "${i + 1}. "
                else -> "• "
            }
            result.append(marker).append(line.drop(old[i].length))
            repeat(marker.length) { replacement.add(Mark(align = marks[pos].align)) }
            replacement.addAll(marks.subList(pos + old[i].length, pos + line.length))
            pos += line.length
        }
        val updated = marks.take(lo) + replacement + marks.drop(hi)
        val end = lo + result.length
        return change(updated, TextRange(if (selection.collapsed) end else lo, end), text.replaceRange(lo, hi, result))
    }
}

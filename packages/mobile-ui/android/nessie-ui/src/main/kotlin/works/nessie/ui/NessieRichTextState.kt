package works.nessie.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextDecoration

/** `continues` is the command the next typed word still takes. */
internal data class RichChange(
    val document: RichDocument, val selection: TextRange, val continues: NessieRichTextCommand? = null,
)

internal interface RichDocument {
    val text: String
    val source: String
    val commands: List<NessieRichTextCommand>
    fun styled(palette: NessiePalette): AnnotatedString
    fun linkDestination(selection: TextRange): String
    fun apply(command: NessieRichTextCommand, selection: TextRange, href: String = ""): RichChange?
    fun type(selection: TextRange, input: String, pending: NessieRichTextCommand?): RichChange
    fun active(command: NessieRichTextCommand, selection: TextRange): Boolean
    fun validLink(value: String) = isRichTextLink(value)
}

internal class MarkdownDocument(override val source: String) : RichDocument {
    private val model = RichMarkdown(source)
    override val text = model.text
    override val commands = NessieRichTextCommand.entries.takeWhile { it != NessieRichTextCommand.Underline }
    override fun styled(palette: NessiePalette) = model.styled(palette)
    override fun linkDestination(selection: TextRange) = model.linkDestination(selection)
    private fun display(edit: MarkdownEdit): RichChange {
        val next = MarkdownDocument(edit.source)
        return RichChange(next, TextRange(
            next.model.displayOffset(edit.selection.start), next.model.displayOffset(edit.selection.end),
        ), edit.continues?.let { marker -> commands.firstOrNull { it.marker == marker } })
    }
    override fun active(command: NessieRichTextCommand, selection: TextRange) = command in model.active(selection)
    override fun apply(command: NessieRichTextCommand, selection: TextRange, href: String) =
        model.apply(command, selection, href)?.let(::display)
    override fun type(selection: TextRange, input: String, pending: NessieRichTextCommand?) =
        display(model.literalEdit(selection, input, pending?.marker))
}

/**
 * What a rich text editor and the `NessieRichTextBar` that formats it share: the text, its selection
 * and whether it is being edited. A screen that shows the bar remembers one and passes it to both.
 */
@Stable
class NessieRichTextState internal constructor() {
    /** The text has the caret. Show the bar while this is true. */
    var isFocused by mutableStateOf(false)
        internal set
    internal var document: RichDocument by mutableStateOf(MarkdownDocument(""))
    internal var field by mutableStateOf(TextFieldValue())
        private set
    internal var pending by mutableStateOf<NessieRichTextCommand?>(null)
        private set
    internal var linkSelection by mutableStateOf<TextRange?>(null)
        private set
    internal var href by mutableStateOf("")
    internal var save: (String) -> Unit = {}
    internal val focus = FocusRequester()
    private var compositionSelection: TextRange? = null

    /** Shows a text that did not come from typing here. */
    internal fun adopt(next: RichDocument) {
        display(RichChange(next, TextRange(field.selection.end.coerceAtMost(next.text.length))))
        pending = null
        linkSelection = null
    }

    private fun display(change: RichChange) {
        document = change.document
        compositionSelection = null
        field = TextFieldValue(change.document.text, change.selection)
    }

    private fun edit(change: RichChange) {
        display(change)
        save(change.document.source)
    }

    internal fun type(next: TextFieldValue) {
        val previousSelection = field.selection
        field = next
        if (next.composition != null) {
            if (compositionSelection == null) compositionSelection = previousSelection
            return
        }
        val originalSelection = compositionSelection ?: previousSelection
        compositionSelection = null
        if (next.text == document.text) return
        val (replaced, inserted) = richTextChange(document.text, next.text, originalSelection)
        val change = document.type(replaced, inserted, pending)
        edit(change)
        if (inserted.isNotEmpty()) pending = change.continues
    }

    /** Applies a command to the selection. A link asks for its address first. */
    internal fun choose(command: NessieRichTextCommand) {
        // The word the keyboard is still composing is part of the text the command formats.
        if (field.composition != null) type(field.copy(composition = null))
        if (command == NessieRichTextCommand.Link) {
            href = document.linkDestination(field.selection)
            linkSelection = field.selection
            return
        }
        val change = document.apply(command, field.selection)
        if (change != null) edit(change)
        val inline = command.marker != null || command == NessieRichTextCommand.Underline ||
            command == NessieRichTextCommand.Strike
        pending = if (change == null && inline && pending != command) command else null
        focus.requestFocus()
    }

    /** A command chosen with no words selected turns that format round for what is typed next. */
    internal fun isActive(command: NessieRichTextCommand) =
        (pending == command) != document.active(command, field.selection)

    internal val canLink: Boolean
        get() = document.validLink(href) ||
            href.isEmpty() && linkSelection?.let { document.linkDestination(it).isNotEmpty() } == true

    internal fun applyLink() {
        linkSelection?.let { document.apply(NessieRichTextCommand.Link, it, href) }?.let(::edit)
        closeLink()
    }

    internal fun closeLink() {
        linkSelection = null
        focus.requestFocus()
    }
}

/** The state a `NessieRichTextEditor` and its `NessieRichTextBar` share. */
@Composable
fun rememberNessieRichTextState(): NessieRichTextState = remember { NessieRichTextState() }

/** Prefer the actual selected run when identical text nearby makes a diff ambiguous. */
internal fun richTextChange(old: String, new: String, selection: TextRange): Pair<TextRange, String> {
    val tail = old.length - selection.max
    if (selection.max <= old.length && new.length >= selection.min + tail &&
        new.startsWith(old.take(selection.min)) && new.endsWith(old.takeLast(tail))) {
        return selection to new.substring(selection.min, new.length - tail)
    }
    var start = old.commonPrefixWith(new).length
    if (start > 0 && old.getOrNull(start)?.isLowSurrogate() == true) start--
    var end = old.drop(start).commonSuffixWith(new.drop(start)).length
    if (end > 0 && old[old.length - end].isLowSurrogate()) end--
    return TextRange(start, old.length - end) to new.substring(start, new.length - end)
}

private fun RichMarkdown.styled(palette: NessiePalette) = buildAnnotatedString {
    append(text)
    for (span in spans) {
        val style = when (span.command) {
            NessieRichTextCommand.Bold -> SpanStyle(fontWeight = FontWeight.Bold)
            NessieRichTextCommand.Italic -> SpanStyle(fontStyle = FontStyle.Italic)
            NessieRichTextCommand.Heading2 -> SpanStyle(
                fontSize = NessieTextRole.Title.style.fontSize, fontWeight = FontWeight.Bold,
            )
            NessieRichTextCommand.Heading3 -> SpanStyle(
                fontSize = NessieTextRole.Heading.style.fontSize, fontWeight = FontWeight.Bold,
            )
            NessieRichTextCommand.Quote -> SpanStyle(color = palette.inkMuted)
            NessieRichTextCommand.InlineCode, NessieRichTextCommand.CodeBlock ->
                SpanStyle(fontFamily = FontFamily.Monospace, background = palette.surfaceRaised)
            NessieRichTextCommand.Link -> SpanStyle(color = palette.link, textDecoration = TextDecoration.Underline)
            else -> if (span.media) SpanStyle(color = palette.link, textDecoration = TextDecoration.Underline)
                else continue
        }
        addStyle(style, displayOffset(span.contentStart), displayOffset(span.contentEnd))
    }
}

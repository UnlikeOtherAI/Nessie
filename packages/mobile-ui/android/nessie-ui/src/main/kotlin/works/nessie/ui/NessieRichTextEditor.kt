package works.nessie.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration

data class NessieRichTextLabels(
    val command: (NessieRichTextCommand) -> String,
    val linkUrl: String,
    val save: String,
    val cancel: String,
)

internal data class RichChange(val document: RichDocument, val selection: TextRange)

internal interface RichDocument {
    val text: String
    val source: String
    val commands: List<NessieRichTextCommand>
    fun styled(palette: NessiePalette): AnnotatedString
    fun linkDestination(selection: TextRange): String
    fun apply(command: NessieRichTextCommand, selection: TextRange, href: String = ""): RichChange?
    fun type(selection: TextRange, input: String, pending: NessieRichTextCommand?): RichChange
    fun active(command: NessieRichTextCommand, selection: TextRange) = false
    fun validLink(value: String) = isRichTextLink(value)
}

private class MarkdownDocument(override val source: String) : RichDocument {
    private val model = RichMarkdown(source)
    override val text = model.text
    override val commands = NessieRichTextCommand.entries.takeWhile { it != NessieRichTextCommand.Underline }
    override fun styled(palette: NessiePalette) = model.styled(palette)
    override fun linkDestination(selection: TextRange) = model.linkDestination(selection)
    private fun display(edit: MarkdownEdit): RichChange {
        val next = MarkdownDocument(edit.source)
        return RichChange(next, TextRange(
            next.model.displayOffset(edit.selection.start), next.model.displayOffset(edit.selection.end),
        ))
    }
    override fun apply(command: NessieRichTextCommand, selection: TextRange, href: String) =
        model.apply(command, selection, href)?.let(::display)
    override fun type(selection: TextRange, input: String, pending: NessieRichTextCommand?) =
        display(model.literalEdit(selection, input, pending?.marker))
}

/** Native text selection, IME composition and a translated toolbar for both email formats. */
@Composable
fun NessieRichTextEditor(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    labels: NessieRichTextLabels,
    modifier: Modifier = Modifier,
    html: NessieParagraphFormat? = null,
) {
    fun read(source: String): RichDocument = if (html == null) MarkdownDocument(source) else html.read(source)
    var model by remember(html) { mutableStateOf(read(value)) }
    var field by remember { mutableStateOf(TextFieldValue(model.text)) }
    var compositionSelection by remember { mutableStateOf<TextRange?>(null) }
    var pending by remember { mutableStateOf<NessieRichTextCommand?>(null) }
    var linkSelection by remember { mutableStateOf<TextRange?>(null) }
    var href by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val palette = LocalNessiePalette.current

    fun display(change: RichChange) {
        model = change.document
        compositionSelection = null
        field = TextFieldValue(change.document.text, change.selection)
    }

    SideEffect {
        if (value != model.source) {
            val next = read(value)
            display(RichChange(next, TextRange(field.selection.end.coerceAtMost(next.text.length))))
            pending = null
            linkSelection = null
        }
    }
    fun saveEdit(edit: RichChange) {
        display(edit)
        onValueChange(edit.document.source)
    }

    NessieFormField(label, modifier) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        ) {
            for (command in model.commands) {
                val active = pending == command || model.active(command, field.selection)
                NessieButton(
                    command.symbol,
                    onClick = {
                        if (command == NessieRichTextCommand.Link) {
                            linkSelection = field.selection
                            href = model.linkDestination(field.selection)
                        } else {
                            val edit = model.apply(command, field.selection)
                            if (edit != null) saveEdit(edit)
                            val inline = command.marker != null || command == NessieRichTextCommand.Underline ||
                                command == NessieRichTextCommand.Strike
                            pending = if (edit == null && inline && pending != command) command else null
                            focus.requestFocus()
                        }
                    },
                    modifier = Modifier.semantics {
                        contentDescription = labels.command(command)
                        selected = active
                    },
                    enabled = field.composition == null,
                    variant = if (active) NessieButtonVariant.Tinted else NessieButtonVariant.Secondary,
                    size = NessieButtonSize.Compact,
                )
            }
        }
        linkSelection?.let { selection ->
            NessieTextField(
                href, { href = it }, labels.linkUrl,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieButton(
                    labels.save,
                    onClick = {
                        model.apply(NessieRichTextCommand.Link, selection, href)?.let(::saveEdit)
                        linkSelection = null
                        focus.requestFocus()
                    },
                    enabled = model.validLink(href) || href.isEmpty() && model.linkDestination(selection).isNotEmpty(),
                )
                NessieButton(labels.cancel, onClick = {
                    linkSelection = null
                    focus.requestFocus()
                })
            }
        }
        val styles = remember(model, palette) { model.styled(palette) }
        BasicTextField(
            value = field,
            onValueChange = { next ->
                val previousSelection = field.selection
                field = next
                if (next.composition != null) {
                    if (compositionSelection == null) compositionSelection = previousSelection
                } else {
                    val originalSelection = compositionSelection ?: previousSelection
                    compositionSelection = null
                    if (next.text != model.text) {
                        val (replaced, inserted) = richTextChange(model.text, next.text, originalSelection)
                        saveEdit(model.type(replaced, inserted, pending))
                        if (inserted.isNotEmpty()) pending = null
                    }
                }
            },
            modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = label },
            readOnly = linkSelection != null,
            minLines = 5,
            maxLines = 12,
            textStyle = NessieTextRole.Body.style.copy(color = palette.ink),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            interactionSource = interaction,
            cursorBrush = SolidColor(palette.link),
            visualTransformation = VisualTransformation {
                TransformedText(if (it.text == model.text) styles else it, OffsetMapping.Identity)
            },
        ) { inner ->
            // Aligned paragraphs need the available line width, including when a line is very short.
            Box(Modifier.nessieFieldFrame(palette, focused, false).padding(vertical = NessieSpace.s8),
                propagateMinConstraints = true) { inner() }
        }
    }
}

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

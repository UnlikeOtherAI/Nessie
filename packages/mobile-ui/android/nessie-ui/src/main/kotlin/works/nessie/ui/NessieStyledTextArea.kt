package works.nessie.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation

/**
 * Several lines of text in which single words are bold, struck through, a link and so on, as tall as what is written.
 * The host keeps the text in its own form: `onEdit` gives every change as the characters that were replaced and what
 * took their place. The host applies it, sets `selection` to where the caret then stands, and passes the new `runs`.
 * So everything a person did not touch stays exactly as it was. `onSelectionChange` reports a caret or a selection a
 * person moved, never the one an edit left. `takesFocus` puts the caret in the field when it appears. Put a
 * `NessieFormatBar` above it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun NessieStyledTextArea(
    runs: List<NessieRichRun>,
    selection: TextRange,
    onSelectionChange: (TextRange) -> Unit,
    onEdit: (TextRange, String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    takesFocus: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    val text = runs.words
    val styled = remember(runs, palette) { runs.styled(palette) }
    var field by remember { mutableStateOf(TextFieldValue(text, selection.within(text))) }
    var focused by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val caret = rememberCaretReveal(focused, field.selection)
    // The keyboard's own state stays as long as it says the same, so a word it is composing is not cut short.
    val shown = if (field.text == text && field.selection == selection) {
        field
    } else {
        TextFieldValue(text, selection.within(text))
    }
    // Two changes can come before the next frame, so each is compared with the one before it.
    SideEffect { if (field != shown) field = shown }
    if (takesFocus) LaunchedEffect(Unit) { focus.requestFocus() }
    BasicTextField(
        value = shown,
        onValueChange = { next ->
            val previous = field
            field = next
            if (next.text != previous.text) {
                val (replaced, inserted) = richTextChange(previous.text, next.text, previous.selection)
                onEdit(replaced, inserted)
            } else if (next.selection != previous.selection) {
                onSelectionChange(next.selection)
            }
        },
        modifier = modifier
            .fillMaxWidth()
            .bringIntoViewRequester(caret.requester)
            .focusRequester(focus)
            .onFocusChanged { focused = it.isFocused }
            .semantics { contentDescription = placeholder },
        textStyle = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        onTextLayout = { caret.layout = it },
        cursorBrush = SolidColor(palette.link),
        visualTransformation = VisualTransformation {
            TransformedText(if (it.text == styled.text) styled else it, OffsetMapping.Identity)
        },
    ) { inner ->
        Box(
            Modifier
                .nessieFieldFrame(palette, focused, false)
                .fillMaxWidth()
                .padding(vertical = NessieSpace.s12),
        ) {
            if (text.isEmpty()) NessieText(placeholder, color = NessieColorRole.InkSubtle)
            inner()
        }
    }
}

internal val List<NessieRichRun>.words: String get() = joinToString("") { it.text }

internal fun TextRange.within(text: String) = TextRange(start.coerceIn(0, text.length), end.coerceIn(0, text.length))

/** The runs as a field draws them. A link looks like one; whether it opens is the field's own matter. */
internal fun List<NessieRichRun>.styled(palette: NessiePalette): AnnotatedString = buildAnnotatedString {
    for (run in this@styled) {
        val start = length
        append(run.text)
        val isLink = run.target != null
        addStyle(
            SpanStyle(
                color = if (isLink || run.isHighlighted) palette.link else palette.ink,
                fontWeight = if (run.bold) FontWeight.Bold else null,
                fontStyle = if (run.italic) FontStyle.Italic else null,
                fontFamily = if (run.code) FontFamily.Monospace else null,
                background = when {
                    run.isHighlighted -> palette.accentSoft
                    run.code -> palette.surfaceRaised
                    else -> Color.Unspecified
                },
                textDecoration = (if (isLink) run.copy(underline = true) else run).decoration(),
            ),
            start,
            length,
        )
    }
}

/** Keeps the caret of a growing text in view: the page around it scrolls and cannot know where the caret is. */
@OptIn(ExperimentalFoundationApi::class)
@Stable
internal class CaretReveal {
    val requester = BringIntoViewRequester()
    var layout by mutableStateOf<TextLayoutResult?>(null)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun rememberCaretReveal(focused: Boolean, selection: TextRange): CaretReveal {
    val reveal = remember { CaretReveal() }
    val density = LocalDensity.current
    val keyboard = WindowInsets.ime.getBottom(density)
    val margin = with(density) { NessieSpace.s8.toPx() }
    LaunchedEffect(focused, selection, reveal.layout, keyboard) {
        val shown = reveal.layout
        if (!focused || shown == null) return@LaunchedEffect
        val line = shown.getCursorRect(selection.end.coerceIn(0, shown.layoutInput.text.length))
        reveal.requester.bringIntoView(line.copy(top = line.top - margin, bottom = line.bottom + margin))
    }
    return reveal
}

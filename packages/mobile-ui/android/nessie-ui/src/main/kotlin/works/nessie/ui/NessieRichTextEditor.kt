package works.nessie.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation

/** `format` and `attach` name the two buttons of `NessieRichTextBar`; `save` finishes a link. */
data class NessieRichTextLabels(
    val command: (NessieRichTextCommand) -> String,
    val linkUrl: String,
    val save: String,
    val format: String,
    val attach: String,
)

/**
 * `Field`: a labelled field in a form, with its formatting row above it. `Page`: the body of a letter
 * or a document, with no label, no frame and no row; the screen shows a `NessieRichTextBar` as its
 * bottom bar while the text is edited.
 */
enum class NessieRichTextStyle { Field, Page }

/**
 * Native text selection and IME composition for both email formats. It is as tall as what is
 * written: the screen around it scrolls, never the text inside it. Pass the `state` that the
 * screen's `NessieRichTextBar` uses; a field formats itself and needs none.
 */
@Composable
fun NessieRichTextEditor(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    labels: NessieRichTextLabels,
    modifier: Modifier = Modifier,
    html: NessieParagraphFormat? = null,
    style: NessieRichTextStyle = NessieRichTextStyle.Field,
    state: NessieRichTextState = rememberNessieRichTextState(),
) {
    fun read(source: String): RichDocument = if (html == null) MarkdownDocument(source) else html.read(source)
    // The first frame already shows the text.
    remember(state, html) { read(value).also(state::adopt) }
    SideEffect {
        state.save = onValueChange
        if (value != state.document.source) state.adopt(read(value))
    }
    when (style) {
        NessieRichTextStyle.Field -> NessieFormField(label, modifier) {
            RichTextCommands(state, labels)
            RichTextInput(state, label, Modifier, minLines = FIELD_LINES) { inner ->
                // Aligned paragraphs need the available line width, including when a line is very short.
                Box(
                    Modifier
                        .nessieFieldFrame(LocalNessiePalette.current, state.isFocused, false)
                        .padding(vertical = NessieSpace.s8),
                    propagateMinConstraints = true,
                ) { inner() }
            }
        }
        NessieRichTextStyle.Page -> RichTextInput(state, label, modifier, minLines = PAGE_LINES) { inner ->
            Box(propagateMinConstraints = true) {
                if (state.field.text.isEmpty()) NessieText(label, color = NessieColorRole.InkSubtle)
                inner()
            }
        }
    }
    NessieSheet(
        labels.command(NessieRichTextCommand.Link),
        isPresented = state.linkSelection != null,
        onClose = state::closeLink,
        confirm = NessieSheetAction(labels.save, enabled = state.canLink, onClick = state::applyLink),
    ) {
        NessiePageMargin {
            NessieTextField(
                state.href,
                { state.href = it },
                labels.linkUrl,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
            )
        }
    }
}

private const val FIELD_LINES = 5
private const val PAGE_LINES = 3

/** The text itself. The page around it scrolls and cannot know where the caret is, so the text says so. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RichTextInput(
    state: NessieRichTextState,
    label: String,
    modifier: Modifier,
    minLines: Int,
    decoration: @Composable (inner: @Composable () -> Unit) -> Unit,
) {
    val palette = LocalNessiePalette.current
    val document = state.document
    val styles = remember(document, palette) { document.styled(palette) }
    val caret = remember { BringIntoViewRequester() }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val density = LocalDensity.current
    val keyboard = WindowInsets.ime.getBottom(density)
    val margin = with(density) { NessieSpace.s16.toPx() }
    LaunchedEffect(state.isFocused, state.field.selection, layout, keyboard) {
        val shown = layout
        if (!state.isFocused || shown == null) return@LaunchedEffect
        val line = shown.getCursorRect(state.field.selection.end.coerceIn(0, shown.layoutInput.text.length))
        caret.bringIntoView(line.copy(top = line.top - margin, bottom = line.bottom + margin))
    }
    BasicTextField(
        value = state.field,
        onValueChange = state::type,
        modifier = modifier
            .fillMaxWidth()
            .bringIntoViewRequester(caret)
            .focusRequester(state.focus)
            .onFocusChanged { state.isFocused = it.isFocused }
            .semantics { contentDescription = label },
        readOnly = state.linkSelection != null,
        minLines = minLines,
        textStyle = NessieTextRole.Body.style.copy(color = palette.ink),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        onTextLayout = { layout = it },
        cursorBrush = SolidColor(palette.link),
        visualTransformation = VisualTransformation {
            TransformedText(if (it.text == document.text) styles else it, OffsetMapping.Identity)
        },
        decorationBox = decoration,
    )
}

/** The formatting buttons themselves, for the row of a field and for the bar of a page. */
@Composable
private fun RichTextCommands(state: NessieRichTextState, labels: NessieRichTextLabels, modifier: Modifier = Modifier) {
    val palette = LocalNessiePalette.current
    Row(modifier.horizontalScroll(rememberScrollState())) {
        for (command in state.document.commands) {
            val active = state.isActive(command)
            val tint = if (active) palette.link else palette.ink
            NessiePressable(
                { state.choose(command) },
                Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
                feedback = NessieFeedback.Fade,
                label = labels.command(command),
                isSelected = active,
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .size(NessieSize.controlCompact)
                        .background(if (active) palette.accentSoft else Color.Transparent, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    val icon = command.icon
                    if (icon != null) NessieIcon(icon, tint = tint)
                    else NessieText(command.title, role = NessieTextRole.BodyStrong, tint = tint)
                }
            }
        }
    }
}

/**
 * The tools of a page being written, on a pill above the keyboard: formatting, and what can be
 * attached. Pass it as the `bottomBar` of a `NessieScreen`, and only while the state `isFocused`.
 * With no `attachments` there is no paperclip; `showsCommands` opens it with the formatting out.
 */
@Composable
fun NessieRichTextBar(
    state: NessieRichTextState,
    labels: NessieRichTextLabels,
    modifier: Modifier = Modifier,
    attachments: List<NessieMenuItem> = emptyList(),
    showsCommands: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    var open by remember { mutableStateOf(showsCommands) }
    Column(
        modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier
                .widthIn(max = NessieSize.readableWidth)
                .fillMaxWidth()
                .padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            contentAlignment = Alignment.CenterEnd,
        ) {
            Row(
                Modifier
                    .nessieElevation(NessieElevation.Floating, CircleShape)
                    .clip(CircleShape)
                    .background(palette.surface)
                    .background(palette.surfaceRaised)
                    .border(NessieSize.borderWidth, palette.border, CircleShape)
                    .padding(horizontal = NessieSpace.s8),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieIconButton(
                    NessieIconName.TextFormat,
                    labels.format,
                    { open = !open },
                    variant = if (open) NessieIconButtonVariant.Tinted else NessieIconButtonVariant.Plain,
                )
                AnimatedVisibility(open, Modifier.weight(1f, fill = false)) { RichTextCommands(state, labels) }
                if (attachments.isNotEmpty()) {
                    NessieMenu(listOf(attachments), labels.attach) {
                        Box(
                            Modifier.size(NessieSize.touchTarget),
                            contentAlignment = Alignment.Center,
                        ) {
                            NessieIcon(NessieIconName.Attachment, size = NessieIconSize.Lg)
                        }
                    }
                }
            }
        }
    }
}

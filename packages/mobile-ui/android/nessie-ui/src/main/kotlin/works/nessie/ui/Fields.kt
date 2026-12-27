package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation

/** Internal: the frame every field shares: surface, border, and the focus and error states. */
@Composable
internal fun Modifier.nessieFieldFrame(
    palette: NessiePalette,
    focused: Boolean,
    hasError: Boolean,
    enabled: Boolean = true,
): Modifier {
    val shape = RoundedCornerShape(look.controlRadius)
    val color = when {
        hasError -> palette.danger
        focused -> palette.accent
        look.isOpen -> Color.Transparent
        else -> palette.border
    }
    return alpha(if (enabled) 1f else NessieOpacity.disabled)
        .heightIn(min = NessieSize.controlRegular)
        .background(if (look.isOpen) palette.surfaceRaised else palette.surface, shape)
        .border(if (focused || hasError) NessieSpace.s2 else NessieSize.borderWidth, color, shape)
        .padding(horizontal = NessieSpace.s12)
}

/**
 * A label above a control, with help below it or the error that replaces the help.
 * Every labelled control in a form sits in one of these.
 */
@Composable
fun NessieFormField(
    label: String,
    modifier: Modifier = Modifier,
    isRequired: Boolean = false,
    help: String? = null,
    error: String? = null,
    content: @Composable () -> Unit,
) {
    val required = LocalNessieStrings.current.required
    Column(modifier.nessieMargin().fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            NessieText(label, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            if (isRequired) {
                NessieText(
                    "*",
                    Modifier.semantics { contentDescription = required },
                    role = NessieTextRole.Footnote,
                    color = NessieColorRole.DangerText,
                )
            }
        }
        content()
        if (!error.isNullOrEmpty()) {
            Row(
                Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieIcon(NessieIconName.Error, size = NessieIconSize.Sm, color = NessieColorRole.DangerText)
                NessieText(
                    error,
                    Modifier.weight(1f),
                    role = NessieTextRole.Footnote,
                    color = NessieColorRole.DangerText,
                )
            }
        } else if (help != null) {
            NessieText(help, role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle)
        }
    }
}

/** Internal: runs `onSubmit` for whichever action key the keyboard shows. */
private fun submitActions(onSubmit: (() -> Unit)?): KeyboardActions =
    if (onSubmit == null) {
        KeyboardActions.Default
    } else {
        KeyboardActions(
            onDone = { onSubmit() },
            onGo = { onSubmit() },
            onSearch = { onSubmit() },
            onSend = { onSubmit() },
        )
    }

/** Internal: the text of a field with its caret, and what to do with an edit of either. */
private class FieldText(val shown: TextFieldValue, val change: (TextFieldValue) -> Unit)

/** Internal: keeps the caret of a field whose host only knows its text. */
@Composable
private fun rememberFieldText(value: String, startsAtEnd: Boolean, onValueChange: (String) -> Unit): FieldText {
    val start = if (startsAtEnd) TextRange(value.length) else TextRange.Zero
    var typed by remember { mutableStateOf(TextFieldValue(value, start)) }
    // The keyboard may send a second edit before the host has answered the first one.
    var told by remember(value) { mutableStateOf(value) }
    val shown = typed.copy(text = value)
    // A shorter text from the host pulls the caret back, and it stays there when the text grows again.
    SideEffect { if (shown.selection != typed.selection || shown.composition != typed.composition) typed = shown }
    return FieldText(shown) { next ->
        typed = next
        val isNew = next.text != told
        told = next.text
        if (isNew) onValueChange(next.text)
    }
}

/**
 * One line of text. `isSecure` hides what is typed and adds a show/hide button. `keyboardOptions`
 * picks the keyboard, and `onSubmit` runs when its action key is pressed. A field that takes the
 * focus by itself, over a value to go on writing, `startsAtEnd` of it.
 */
@Composable
fun NessieTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    icon: NessieIconName? = null,
    isSecure: Boolean = false,
    hasError: Boolean = false,
    enabled: Boolean = true,
    maxLength: Int? = null,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    onSubmit: (() -> Unit)? = null,
    startsAtEnd: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    val strings = LocalNessieStrings.current
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    var revealed by remember { mutableStateOf(false) }
    val text = rememberFieldText(value, startsAtEnd) { typed ->
        onValueChange(if (maxLength == null) typed else typed.take(maxLength))
    }
    BasicTextField(
        value = text.shown,
        onValueChange = text.change,
        modifier = modifier.nessieMargin().fillMaxWidth(),
        enabled = enabled,
        textStyle = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink),
        keyboardOptions = if (isSecure) keyboardOptions.copy(keyboardType = KeyboardType.Password) else keyboardOptions,
        keyboardActions = submitActions(onSubmit),
        singleLine = true,
        visualTransformation = if (isSecure && !revealed) PasswordVisualTransformation() else VisualTransformation.None,
        interactionSource = interaction,
        cursorBrush = SolidColor(palette.link),
    ) { field ->
        Row(
            Modifier.nessieFieldFrame(palette, focused, hasError, enabled),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) NessieIcon(icon, color = NessieColorRole.InkSubtle)
            Box(Modifier.weight(1f)) {
                if (value.isEmpty()) NessieText(placeholder, color = NessieColorRole.InkSubtle, maxLines = 1)
                field()
            }
            if (isSecure) {
                NessiePressable(
                    { revealed = !revealed },
                    feedback = NessieFeedback.Fade,
                    label = if (revealed) strings.hide else strings.show,
                ) {
                    NessieIcon(
                        if (revealed) NessieIconName.EyeOff else NessieIconName.Eye,
                        color = NessieColorRole.InkSubtle,
                    )
                }
            } else if (focused && value.isNotEmpty()) {
                NessiePressable({ onValueChange("") }, feedback = NessieFeedback.Fade, label = strings.clear) {
                    NessieIcon(NessieIconName.CloseCircle, color = NessieColorRole.InkSubtle)
                }
            }
        }
    }
}

/**
 * Several lines of text that grow with what is written, between a least and a most number of lines.
 * `startsAtEnd` is that of `NessieTextField`.
 */
@Composable
fun NessieTextArea(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    minLines: Int = 3,
    maxLines: Int = 8,
    hasError: Boolean = false,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    startsAtEnd: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    val text = rememberFieldText(value, startsAtEnd, onValueChange)
    BasicTextField(
        value = text.shown,
        onValueChange = text.change,
        modifier = modifier.nessieMargin().fillMaxWidth(),
        enabled = enabled,
        textStyle = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink),
        keyboardOptions = keyboardOptions,
        minLines = minLines,
        maxLines = maxOf(minLines, maxLines),
        interactionSource = interaction,
        cursorBrush = SolidColor(palette.link),
    ) { field ->
        Box(
            Modifier
                .nessieFieldFrame(palette, focused, hasError, enabled)
                .fillMaxWidth()
                .padding(vertical = NessieSpace.s12),
        ) {
            if (value.isEmpty()) NessieText(placeholder, color = NessieColorRole.InkSubtle)
            field()
        }
    }
}

/**
 * One line of a letter's heading, or of any page that is edited in place: a muted label, then the
 * value, over a rule. It has no box and runs to the edges of the page. `content` is what stands after
 * the label when it is not text to type: a fact, or a menu.
 */
@Composable
fun NessieInlineField(label: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(modifier.fillMaxWidth()) {
        InlineLine(label, content)
        NessieDivider(inset = NessieSpace.s16)
    }
}

@Composable
private fun InlineLine(label: String, content: @Composable () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = NessieSize.controlRegular)
            .padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s12),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
    ) {
        NessieText(label, color = NessieColorRole.InkMuted, maxLines = 1)
        Box(Modifier.weight(1f)) { content() }
    }
}

/**
 * The same line with text to type. Long text wraps and the line grows; the keyboard's action key
 * moves on, so the value never holds a line break.
 */
@Composable
fun NessieInlineField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    onFocusChange: (Boolean) -> Unit = {},
) {
    val palette = LocalNessiePalette.current
    Column(modifier.fillMaxWidth()) {
        // The label and the space around the words are part of the field, so a tap anywhere starts it.
        BasicTextField(
            value = value,
            onValueChange = { text -> onValueChange(text.replace(lineBreaks, " ")) },
            modifier = Modifier
                .fillMaxWidth()
                .onFocusChanged { onFocusChange(it.isFocused) }
                .semantics { contentDescription = label },
            enabled = enabled,
            textStyle = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink),
            keyboardOptions = keyboardOptions.copy(imeAction = ImeAction.Next),
            cursorBrush = SolidColor(palette.link),
        ) { words -> InlineLine(label, words) }
        NessieDivider(inset = NessieSpace.s16)
    }
}

private val lineBreaks = Regex("[\\r\\n]+")

/**
 * The search field above a list. It filters as the person types; the list below shows the result.
 * With no placeholder it says “Search” in the host's language.
 */
@Composable
fun NessieSearchField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    onSubmit: (() -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    val strings = LocalNessieStrings.current
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier.nessieMargin().fillMaxWidth(),
        textStyle = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink),
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            imeAction = ImeAction.Search,
        ),
        keyboardActions = submitActions(onSubmit),
        singleLine = true,
        cursorBrush = SolidColor(palette.link),
    ) { field ->
        Row(
            Modifier
                .heightIn(min = if (look.isOpen) NessieSize.controlRegular else NessieSize.controlCompact)
                .background(palette.surfaceRaised, RoundedCornerShape(look.controlRadius))
                .padding(horizontal = NessieSpace.s12),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieIcon(NessieIconName.Search, color = NessieColorRole.InkSubtle)
            Box(Modifier.weight(1f).padding(vertical = NessieSpace.s6)) {
                if (value.isEmpty()) {
                    NessieText(placeholder ?: strings.search, color = NessieColorRole.InkSubtle, maxLines = 1)
                }
                field()
            }
            if (value.isNotEmpty()) {
                NessiePressable({ onValueChange("") }, feedback = NessieFeedback.Fade, label = strings.clear) {
                    NessieIcon(NessieIconName.CloseCircle, color = NessieColorRole.InkSubtle)
                }
            }
        }
    }
}

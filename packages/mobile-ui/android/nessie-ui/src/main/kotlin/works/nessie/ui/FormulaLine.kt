package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue

private const val LONG_LINES = 5

/**
 * The line above a sheet: the name of the cell and what is in it. While it is being edited it also has the
 * buttons that confirm and cancel. [isEditing] puts the keyboard up and takes it down. Without [canEdit] the
 * content can be read and copied. [error] says under the line why the last content was refused.
 */
@Composable
fun NessieFormulaLine(
    cell: String,
    value: String,
    onValueChange: (String) -> Unit,
    isEditing: Boolean,
    onEditingChange: (Boolean) -> Unit,
    labels: NessieSheetLabels,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
    canEdit: Boolean = true,
    error: String? = null,
) {
    val palette = LocalNessiePalette.current
    Column(modifier.fillMaxWidth().background(palette.surface)) {
        Row(
            Modifier
                .heightIn(min = NessieSize.touchTarget)
                .padding(start = NessieSpace.s12, end = if (isEditing) NessieSpace.s4 else NessieSpace.s12),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieText(
                cell, Modifier.widthIn(min = NessieSize.sheetRowHeader), role = NessieTextRole.CaptionStrong,
                color = NessieColorRole.InkMuted, maxLines = 1,
            )
            Box(Modifier.width(NessieSize.borderWidth).height(NessieSpace.s24).background(palette.divider))
            Box(Modifier.weight(1f)) {
                if (canEdit) {
                    FormulaField(cell, value, onValueChange, isEditing, onEditingChange, labels, onConfirm)
                } else {
                    NessieText(value, role = NessieTextRole.Mono, maxLines = 1, selectable = true)
                }
            }
            if (isEditing) {
                NessieIconButton(NessieIconName.Close, labels.cancel, onCancel, size = NessieButtonSize.Compact)
                NessieIconButton(
                    NessieIconName.Check, labels.confirm, onConfirm,
                    variant = NessieIconButtonVariant.Filled, size = NessieButtonSize.Compact,
                )
            }
        }
        if (!error.isNullOrEmpty()) {
            NessieText(
                error,
                Modifier.padding(start = NessieSpace.s12, end = NessieSpace.s12, bottom = NessieSpace.s8)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                role = NessieTextRole.Footnote,
                color = NessieColorRole.DangerText,
            )
        }
        NessieDivider()
    }
}

@Composable
private fun FormulaField(
    cell: String,
    value: String,
    onValueChange: (String) -> Unit,
    isEditing: Boolean,
    onEditingChange: (Boolean) -> Unit,
    labels: NessieSheetLabels,
    onConfirm: () -> Unit,
) {
    val palette = LocalNessiePalette.current
    val requester = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    var hasFocus by remember { mutableStateOf(false) }
    var typed by remember { mutableStateOf(TextFieldValue(value)) }
    // Content that comes from the host starts with the caret after it, ready to go on writing.
    val shown = if (typed.text == value) typed else TextFieldValue(value, TextRange(value.length))
    // A cell of several lines keeps them: there the return key adds one, and the button confirms.
    val isLong = remember(cell, isEditing) { value.contains('\n') }
    LaunchedEffect(isEditing) {
        if (isEditing && !hasFocus) requester.requestFocus()
        if (!isEditing && hasFocus) focus.clearFocus()
    }
    BasicTextField(
        value = shown,
        onValueChange = {
            typed = it
            if (it.text != value) onValueChange(it.text)
        },
        modifier = Modifier
            .fillMaxWidth()
            .focusRequester(requester)
            .onFocusChanged {
                hasFocus = it.isFocused
                if (it.isFocused && !isEditing) onEditingChange(true)
            }
            .semantics { contentDescription = labels.content + " " + cell },
        textStyle = NessieTextRole.Mono.style.copy(color = palette.ink),
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.None,
            autoCorrectEnabled = false,
            imeAction = if (isLong) ImeAction.Default else ImeAction.Done,
        ),
        keyboardActions = KeyboardActions(onDone = { onConfirm() }),
        singleLine = !isLong,
        maxLines = if (isLong) LONG_LINES else 1,
        cursorBrush = SolidColor(palette.link),
    ) { field ->
        Box(Modifier.heightIn(min = NessieSize.touchTarget), contentAlignment = Alignment.CenterStart) {
            if (value.isEmpty()) {
                NessieText(labels.content, role = NessieTextRole.Mono, color = NessieColorRole.InkSubtle, maxLines = 1)
            }
            field()
        }
    }
}

package works.nessie.ui

import android.net.Uri
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.KeyboardCapitalization

private const val COMPOSER_LINES = 6

/**
 * The composer's text field. A composer that takes files receives what is pasted, dropped or sent by the
 * keyboard, which only Compose's state-based field does; its text is kept in step with `value` here.
 */
@Composable
internal fun ComposerField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    readOnly: Boolean,
    hasLeading: Boolean,
    modifier: Modifier,
    onReceiveContent: ((List<Uri>) -> Unit)?,
) {
    val palette = LocalNessiePalette.current
    val style = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink)
    val keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
    val cursor = SolidColor(palette.link)
    val decoration: @Composable (Boolean, @Composable () -> Unit) -> Unit = { empty, field ->
        Box(
            Modifier
                .heightIn(min = NessieSize.touchTarget)
                .padding(
                    start = if (hasLeading) NessieSpace.s0 else NessieSpace.s12,
                    top = NessieSpace.s12,
                    bottom = NessieSpace.s12,
                ),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (empty) NessieText(placeholder, color = NessieColorRole.InkSubtle, maxLines = 1)
            field()
        }
    }
    if (onReceiveContent == null) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            readOnly = readOnly,
            modifier = modifier,
            textStyle = style,
            keyboardOptions = keyboard,
            maxLines = COMPOSER_LINES,
            cursorBrush = cursor,
        ) { field -> decoration(value.isEmpty(), field) }
    } else {
        ReceivingField(value, onValueChange, readOnly, modifier, onReceiveContent) { state, fieldModifier ->
            BasicTextField(
                state = state,
                modifier = fieldModifier,
                readOnly = readOnly,
                textStyle = style,
                keyboardOptions = keyboard,
                lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = COMPOSER_LINES),
                cursorBrush = cursor,
                decorator = { field -> decoration(state.text.isEmpty(), field) },
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ReceivingField(
    value: String,
    onValueChange: (String) -> Unit,
    readOnly: Boolean,
    modifier: Modifier,
    onReceiveContent: (List<Uri>) -> Unit,
    field: @Composable (TextFieldState, Modifier) -> Unit,
) {
    val state = remember { TextFieldState(value) }
    // What the field last told the caller. Where `value` differs from it, the caller's words win: it set
    // them itself, or it refused what was typed.
    var reported by remember { mutableStateOf(value) }
    val echo = reported
    val change by rememberUpdatedState(onValueChange)
    val receive by rememberUpdatedState(onReceiveContent)
    SideEffect {
        if (value != echo) {
            reported = value
            if (state.text.toString() != value) state.setTextAndPlaceCursorAtEnd(value)
        }
    }
    LaunchedEffect(state) {
        snapshotFlow { state.text.toString() }.collect { typed ->
            if (typed != reported && !readOnly) {
                reported = typed
                change(typed)
            }
        }
    }
    val listener = remember {
        ReceiveContentListener { content ->
            val files = mutableListOf<Uri>()
            // Files are taken; words stay with the field, which pastes them itself, also when they bring a picture.
            val rest = content.consume { item ->
                val file = item.uri?.takeIf { it.scheme == "content" && item.text.isNullOrBlank() }
                if (file != null) files.add(file)
                file != null
            }
            if (files.isNotEmpty()) receive(files)
            rest
        }
    }
    field(state, modifier.contentReceiver(listener))
}

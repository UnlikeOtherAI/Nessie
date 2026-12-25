package works.nessie.chat

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import works.nessie.ui.*

/** A sentence of the screen, in the quiet colour of an explanation. */
@Composable
internal fun AdvancedText(
    text: String, role: NessieTextRole = NessieTextRole.Label, color: NessieColorRole = NessieColorRole.InkMuted,
) {
    NessiePageMargin { NessieText(text, role = role, color = color) }
}

@Composable
internal fun AdvancedNotice(text: String, title: String? = null, tone: NessieTone = NessieTone.Info) {
    NessiePageMargin { NessieNotice(text, title = title, tone = tone) }
}

/** What the last write said: a refusal, or what it did. */
@Composable
internal fun AdvancedOutcome(actions: AdvancedActions) {
    actions.error?.let { AdvancedNotice(it, tone = NessieTone.Danger) }
    actions.notice?.let { AdvancedNotice(it, tone = NessieTone.Success) }
}

@Composable
internal fun AdvancedField(
    label: String, required: Boolean = false, help: String? = null, error: String? = null,
    content: @Composable () -> Unit,
) {
    NessiePageMargin { NessieFormField(label, isRequired = required, help = help, error = error, content = content) }
}

private val codeKeyboard = KeyboardOptions(
    capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii,
)

/** A labelled line of text with its own margin. */
@Composable
internal fun AdvancedInput(
    label: String, text: String, onChange: (String) -> Unit, placeholder: String = "", required: Boolean = false,
    help: String? = null, error: String? = null, secure: Boolean = false, code: Boolean = false,
    enabled: Boolean = true,
) {
    if (secure) SecretOnScreen(text.isNotEmpty())
    AdvancedField(label, required, help, error) {
        NessieTextField(
            text, onChange, placeholder, isSecure = secure, hasError = error != null, enabled = enabled,
            keyboardOptions = if (code && !secure) codeKeyboard else KeyboardOptions.Default,
        )
    }
}

@Composable
internal fun AdvancedLongInput(
    label: String, text: String, onChange: (String) -> Unit, placeholder: String = "", required: Boolean = false,
    help: String? = null, error: String? = null, lines: Int = 3, most: Int = 12, enabled: Boolean = true,
) {
    AdvancedField(label, required, help, error) {
        NessieTextArea(
            text, onChange, placeholder, minLines = lines, maxLines = maxOf(lines, most), hasError = error != null,
            enabled = enabled,
        )
    }
}

@Composable
internal fun <T> AdvancedChoice(
    label: String, value: T?, onChange: (T) -> Unit, options: List<NessieOption<T>>, required: Boolean = false,
    help: String? = null, enabled: Boolean = true,
) {
    AdvancedField(label, required, help) {
        NessieSelect(label, value, onChange, options, enabled = enabled)
    }
}

@Composable
internal fun AdvancedButton(
    title: String, icon: NessieIconName? = null, variant: NessieButtonVariant = NessieButtonVariant.Secondary,
    destructive: Boolean = false, loading: Boolean = false, enabled: Boolean = true, onClick: () -> Unit,
) {
    NessiePageMargin {
        NessieButton(
            title, onClick, icon = icon, variant = variant, destructive = destructive, fullWidth = true,
            isLoading = loading, enabled = enabled && !loading,
        )
    }
}

/** A value to carry elsewhere. It is not a secret. */
@Composable
internal fun AdvancedCopyField(session: AdminSession, label: String, value: String) {
    val context = LocalContext.current
    var copied by remember(value) { mutableStateOf(false) }
    AdvancedField(label) { NessieCodeBlock(value) }
    AdvancedButton(
        if (copied) session.adminText("common.copied") else session.adminText("common.copy"),
        icon = NessieIconName.Copy,
    ) {
        copyText(context, label, value)
        copied = true
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
}

/** A closed part of the screen to open, with its own heading. */
@Composable
internal fun AdvancedFold(title: String, detail: String? = null, content: @Composable ColumnScope.() -> Unit) {
    var open by remember { mutableStateOf(false) }
    NessiePageMargin { NessieDisclosure(title, open, { open = it }, detail = detail, content = content) }
}

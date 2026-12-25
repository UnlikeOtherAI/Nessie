package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieRichTextCommand
import works.nessie.ui.NessieRichTextEditor
import works.nessie.ui.NessieRichTextLabels
import works.nessie.ui.NessieRichTextState
import works.nessie.ui.NessieRichTextStyle
import works.nessie.ui.rememberNessieRichTextState

@Composable
internal fun OutreachBodyEditor(
    session: PageSession,
    label: String,
    value: String,
    email: Boolean,
    onValueChange: (String) -> Unit,
) {
    if (!email) {
        ClientMarketingField(label, value, onValueChange, true)
        return
    }
    EmailBodyEditor(session, label, value, change = onValueChange)
}

/** `Field` in a form. `Page` for an email that is the screen, with the state its formatting bar uses. */
@Composable
internal fun EmailBodyEditor(
    session: PageSession, label: String, value: String,
    style: NessieRichTextStyle = NessieRichTextStyle.Field,
    state: NessieRichTextState = rememberNessieRichTextState(),
    change: (String) -> Unit,
) {
    NessieRichTextEditor(value, change, label, emailEditorLabels(session), style = style, state = state)
}

internal fun emailEditorLabels(session: PageSession) = NessieRichTextLabels(
    command = { command ->
        when (command) {
            NessieRichTextCommand.Heading2 -> outreachCopy(session, "f.heading", "level" to "2")
            NessieRichTextCommand.Heading3 -> outreachCopy(session, "f.heading", "level" to "3")
            else -> outreachCopy(session, "f." + command.name.replaceFirstChar { it.lowercase() })
        }
    },
    linkUrl = outreachCopy(session, "f.linkUrl"),
    save = outreachCopy(session, "t.variant.save"),
    format = outreachCopy(session, "f.label"),
    attach = outreachCopy(session, "m.insert"),
)

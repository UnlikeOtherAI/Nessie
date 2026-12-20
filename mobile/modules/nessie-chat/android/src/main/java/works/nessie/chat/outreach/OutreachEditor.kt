package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieRichTextCommand
import works.nessie.ui.NessieRichTextEditor
import works.nessie.ui.NessieRichTextLabels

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
    EmailBodyEditor(session, label, value, onValueChange)
}

@Composable
internal fun EmailBodyEditor(session: PageSession, label: String, value: String, change: (String) -> Unit) {
    NessieRichTextEditor(value, change, label, NessieRichTextLabels(
        command = { command ->
            when (command) {
                NessieRichTextCommand.Heading2 -> outreachCopy(session, "f.heading", "level" to "2")
                NessieRichTextCommand.Heading3 -> outreachCopy(session, "f.heading", "level" to "3")
                else -> outreachCopy(session, "f." + command.name.replaceFirstChar { it.lowercase() })
            }
        },
        linkUrl = outreachCopy(session, "f.linkUrl"),
        save = outreachCopy(session, "t.variant.save"),
        cancel = outreachCopy(session, "r.actions.cancel"),
    ))
}

package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

/** A message over the chat limit goes as a file, is cut to the limit, or stays to be edited. */
@Composable
internal fun ConversationOversize(
    copy: PageCopy,
    shown: Boolean,
    dismiss: () -> Unit,
    /** Null where a message takes no file. */
    asFile: (() -> Unit)?,
    trim: () -> Unit,
) {
    NessieSheet(copy(if (asFile == null) "That's too long for chat" else "Send as a file?"), shown, dismiss) {
        if (asFile != null) {
            NessieText(copy("This message is longer than %lld characters. Send it as a text file instead?", 4000))
            NessieButton(copy("Send as a file"), { dismiss(); asFile() }, fullWidth = true)
        }
        NessieButton(copy("composer.insertFirst", 4000), { dismiss(); trim() },
            variant = NessieButtonVariant.Secondary, fullWidth = true)
        NessieButton(copy("Keep editing"), dismiss, variant = NessieButtonVariant.Plain, fullWidth = true)
    }
}

package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

private const val TRANSCRIPT_LIMIT = 200_000
private const val TRANSCRIPT_BYTES = 4L * 1024 * 1024

/**
 * The verbatim call transcript, read in place. It is client-reported speech, so it is shown as plain
 * text: nothing in it is loaded or followed.
 */
@Composable
internal fun CardVoiceTranscript(card: ConversationCard, attachment: String, partial: Boolean) {
    val t = card.t
    var presented by remember(attachment) { mutableStateOf(false) }
    NessieLink(t(if (partial) "Partial transcript" else "Full transcript"), onClick = { presented = true })
    if (!presented) return
    val actions = rememberActions()
    val cache = LocalContext.current.cacheDir
    val read = readPage(attachment, actions.version) {
        card.session.previewAttachment("/api/attachments/${segment(attachment)}", cache, TRANSCRIPT_BYTES) {
            it.readText()
        }
    }
    NessieSheet(t("Call transcript"), true, { presented = false }, size = NessieSheetSize.Large) {
        if (read.failed) {
            NessieErrorState(t("This card is unavailable."), onRetry = actions::refresh,
                layout = NessieStateLayout.Inline)
        }
        val text = read.value
        if (text == null) {
            if (read.initialLoading) NessieSpinner(label = t("Loading…"))
        } else {
            SelectionContainer {
                NessieText(text.take(TRANSCRIPT_LIMIT), Modifier.padding(horizontal = NessieSpace.s16))
            }
            if (text.length > TRANSCRIPT_LIMIT) {
                NessieNotice(t("…truncated — this call was long enough that the rest is in the attached file."))
            }
        }
    }
}

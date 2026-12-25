package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import java.time.Instant
import works.nessie.ui.*

private enum class DocsDraftQuestion { Discard, Replace }

/** Words this device still holds for a document: they are offered back, and dropping them is asked about first. */
@Composable
internal fun DocsDraftOffer(
    session: PageSession, draft: DocsDraft, page: DocsPage,
    /** False when this person cannot write the document now; the words are then shown to be copied out. */
    restorable: Boolean, restore: () -> Unit, discard: () -> Unit,
) {
    var question by remember { mutableStateOf<DocsDraftQuestion?>(null) }
    val moved = page.revision != draft.revision
    val line = session.docsDraftStanding(draft, moved, page.updatedAt)
    NessiePageMargin {
        NessieNotice(
            if (restorable) line else line + " " + session.docs("held.readOnly"),
            title = session.docs("held.title"), tone = NessieTone.Warning,
        ) {
            Row(
                Modifier.padding(top = NessieSpace.s8),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                if (restorable) {
                    NessieButton(
                        session.docs("held.restore"),
                        { if (moved) question = DocsDraftQuestion.Replace else restore() },
                        variant = NessieButtonVariant.Primary,
                    )
                }
                NessieButton(session.docs("held.discard"), { question = DocsDraftQuestion.Discard })
            }
        }
    }
    if (!restorable) {
        draft.title?.let { NessiePageMargin { NessieCardHeader(it) } }
        draft.summary?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Info) } }
        draft.body?.let { body ->
            val blocks = remember(body) { DocsContent.read(body).blocks }
            NessiePageMargin { DocsBlocks(session, blocks) {} }
        }
    }
    // The dialog is dismissed before it confirms, so what was asked is taken as it is drawn.
    val asked = question
    val replacing = asked == DocsDraftQuestion.Replace
    NessieConfirm(
        isPresented = asked != null,
        title = session.docs(if (replacing) "held.replaceTitle" else "held.discardTitle"),
        message = session.docs(if (replacing) "held.replaceBody" else "held.discardBody"),
        confirmTitle = session.docs(if (replacing) "held.restore" else "held.discard"),
        cancelTitle = session.docs("action.cancel"),
        onConfirm = { if (replacing) restore() else discard() },
        onDismiss = { question = null },
    )
}

/** Whose words are newer: the held ones, or the saved document's. */
internal fun PageSession.docsDraftStanding(draft: DocsDraft, moved: Boolean, updatedAt: String): String {
    val written = Instant.ofEpochMilli(draft.writtenAt)
    val changed = runCatching { Instant.parse(updatedAt) }.getOrNull()
    val key = when {
        !moved -> "held.same"
        changed != null && changed.isAfter(written) -> "held.serverNewer"
        else -> "held.yoursNewer"
    }
    return docs(key, "mine" to copy.date(written.toString()), "theirs" to copy.date(updatedAt))
}

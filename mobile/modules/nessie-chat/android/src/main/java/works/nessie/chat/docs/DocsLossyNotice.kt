package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/**
 * Shown to somebody who may write a document that a save from here would not keep whole. The web editor drops the
 * same things without a word; here it is asked about first.
 */
@Composable
internal fun DocsLossyNotice(session: PageSession, edit: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieNotice(session.docs("notice.lossy"), tone = NessieTone.Warning) {
            NessieButton(
                session.docs("notice.lossyEdit"), { asking = true }, Modifier.padding(top = NessieSpace.s8),
                icon = NessieIconName.PencilLine,
            )
        }
    }
    NessieConfirm(
        isPresented = asking,
        title = session.docs("notice.lossyTitle"),
        message = session.docs("notice.lossyBody"),
        confirmTitle = session.docs("notice.lossyEdit"),
        cancelTitle = session.docs("action.cancel"),
        onConfirm = edit,
        onDismiss = { asking = false },
    )
}

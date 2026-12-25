package works.nessie.chat

import android.text.format.Formatter
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import works.nessie.ui.*

/**
 * What is known about a website or wireframe besides its drawing, which has the screen: [about] it first, then who is
 * in it, who sees it, what was said about it, its versions and what happened to it.
 */
@Composable
internal fun DocsDesignDetails(
    session: PageSession, page: DocsPage, peers: List<DocsPeer>, writable: Boolean, changed: () -> Unit,
    close: () -> Unit, about: @Composable ColumnScope.(open: (DocsDestination) -> Unit) -> Unit,
) {
    val actions = rememberActions()
    val handler = LocalUriHandler.current
    val open: (DocsDestination) -> Unit = { destination ->
        when (destination) {
            is DocsDestination.Address -> {
                close()
                session.open(destination.path)
            }
            is DocsDestination.External -> actions.submit("link", session.docs("error.actionFailed")) {
                if (!session.follow(destination.href)) handler.openUri(destination.href)
            }
            is DocsDestination.CreatePage -> Unit
        }
    }
    NessieSheet(session.docs("action.details"), isPresented = true, onClose = close, size = NessieSheetSize.Large) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        about(open)
        DocsPresenceSection(session, peers)
        DocsExtras(session, page, writable, open = open, changed = {
            close()
            changed()
        })
    }
}

/**
 * How a web page stands: its size and version, whether it is published, and the files kept with it. [changed] hears
 * whether the page is gone from where it was.
 */
@Composable
internal fun DocsWebAbout(
    session: PageSession, page: DocsPage, version: DocsVersion, writable: Boolean, open: (DocsDestination) -> Unit,
    changed: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val acting = remember { DocsActionState() }
    val size = page.sizeBytes.toLongOrNull()?.let { Formatter.formatFileSize(context, it) }.orEmpty()
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    DocsActions(session, acting, changed)
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    NessieSection {
        NessieListRow(
            projDetails(size, session.copy.date(page.updatedAt)),
            subtitle = session.docs("versions.number", "number" to version.number),
            leading = NessieRowLeading.Icon(page.icon, NessieTone.Neutral),
            accessory = NessieRowAccessory.Pill(session.docs("status.${page.status}"), page.tone),
        )
    }
    DocsReviewNotices(
        session, page, writable, open = open, publish = { acting.request = DocsRequest.Publish(page) },
    )
    NessiePageMargin { NessieNotice(session.docs("web.differs"), tone = NessieTone.Info) }
    DocsSaveAndShare(session, actions, page, DocsApi.downloadPath(page, version), saver)
    DocsAttachments(session, page, writable)
}

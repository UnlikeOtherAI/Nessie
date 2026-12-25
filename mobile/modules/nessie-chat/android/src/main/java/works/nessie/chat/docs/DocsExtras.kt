package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

private enum class DocsExtra(val title: String) {
    Sharing("share.title"), Comments("comments.title"), Versions("versions.title"), Activity("activity.title"),
}

/** The doorways under a page: who can see it, its discussion, its versions and its history. */
@Composable
internal fun DocsExtras(
    session: PageSession, page: DocsPage, writable: Boolean, open: (DocsDestination) -> Unit,
    /** Called after a comment was written. */
    discussed: () -> Unit = {},
    /** Called after an older version was brought back. */
    changed: () -> Unit,
) {
    var shown by remember(page.id) { mutableStateOf<DocsExtra?>(null) }
    NessieSection {
        for (extra in DocsExtra.entries) {
            val icon = when (extra) {
                DocsExtra.Sharing -> NessieIconName.Share
                DocsExtra.Comments -> NessieIconName.Message
                DocsExtra.Versions -> NessieIconName.History
                DocsExtra.Activity -> NessieIconName.List
            }
            NessieListRow(
                session.docs(if (extra == DocsExtra.Sharing) "share.menu" else extra.title),
                leading = NessieRowLeading.Icon(icon, NessieTone.Neutral),
                accessory = NessieRowAccessory.Chevron, onClick = { shown = extra },
            )
        }
    }
    val extra = shown ?: return
    NessieSheet(
        session.docs(extra.title, "title" to page.title), isPresented = true, onClose = { shown = null },
        size = NessieSheetSize.Large,
    ) {
        when (extra) {
            DocsExtra.Sharing -> DocsSharingContent(session, page) {
                shown = null
                open(DocsDestination.Address(it))
            }
            DocsExtra.Comments -> DocsComments(session, page, writable, changed = discussed)
            DocsExtra.Versions -> DocsVersions(session, page, writable) {
                shown = null
                changed()
            }
            DocsExtra.Activity -> DocsActivity(session, page.id)
        }
    }
}

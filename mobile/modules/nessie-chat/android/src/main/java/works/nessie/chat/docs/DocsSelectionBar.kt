package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

/** What can be done with several pages at once, above the list they are picked from. */
@Composable
internal fun DocsSelectionBar(
    session: PageSession, rows: List<DocsPage>, selection: Set<String>, writable: Boolean,
    select: (Set<String>) -> Unit, ask: (DocsRequest) -> Unit, done: () -> Unit,
) {
    val chosen = rows.filter { it.id in selection }
    NessiePageMargin { NessieNotice(session.docs("selection.count", "count" to chosen.size)) }
    DocsBarButton(session.docs("action.selectAll"), null) { select(rows.mapTo(mutableSetOf()) { it.id }) }
    val single = chosen.singleOrNull()
    if (writable && single != null) {
        DocsBarButton(session.docs("action.rename"), NessieIconName.Pencil) { ask(DocsRequest.Rename(single)) }
    }
    if (single != null) {
        DocsBarButton(session.docs("info.title"), NessieIconName.Info) { ask(DocsRequest.Info(single)) }
    }
    if (chosen.isNotEmpty()) {
        DocsBarButton(session.docs("action.download"), NessieIconName.Download) { ask(DocsRequest.Download(chosen)) }
        DocsBarButton(session.docs("action.moveOrCopy"), NessieIconName.Folder) { ask(DocsRequest.Move(chosen)) }
        if (writable) {
            NessiePageMargin {
                NessieButton(
                    session.docs("action.delete"), { ask(DocsRequest.Delete(chosen)) },
                    icon = NessieIconName.Trash, destructive = true, fullWidth = true,
                )
            }
        }
    }
    NessiePageMargin {
        NessieButton(session.docs("action.done"), done, variant = NessieButtonVariant.Primary, fullWidth = true)
    }
}

@Composable
private fun DocsBarButton(title: String, icon: NessieIconName?, onClick: () -> Unit) {
    NessiePageMargin { NessieButton(title, onClick, icon = icon, fullWidth = true) }
}

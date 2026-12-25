package works.nessie.chat

import android.content.ClipboardManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextAlign
import works.nessie.ui.*

/** What can be done with the selected cells, under the grid: open the row's own page, copy, paste, open a
 * link, clear. While a cell is edited it finishes the edit instead, which a list of choices or a date has
 * no key for. The same bar lives in ios/Tables/TableGridBar.swift. */
@Composable
internal fun TableGridBar(session: PageSession, grid: TableGridModel, openRow: (String) -> Unit) {
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val open = grid.editing
    val first = grid.selection?.first
    Row(
        Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (open != null) {
            NessieIconButton(NessieIconName.Close, session.sheets("cancel"), grid::cancel)
            NessieText(
                open.column.name, Modifier.weight(1f), role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
                maxLines = 1, textAlign = TextAlign.Center,
            )
            NessieIconButton(
                NessieIconName.Check, session.sheets("grid.confirm"), { grid.commit(moving = false) },
                variant = NessieIconButtonVariant.Filled,
            )
        } else if (first != null) {
            NessieButton(
                session.tables("grid.openRow"), onClick = { grid.at(first)?.let { openRow(it.first.id) } },
                size = NessieButtonSize.Compact,
            )
            NessieButton(
                session.sheets("copy"), onClick = { copyText(context, session.tables("title"), grid.copied()) },
                size = NessieButtonSize.Compact,
            )
            if (grid.canEdit) {
                NessieButton(
                    session.sheets("paste"),
                    onClick = {
                        val held = context.getSystemService(ClipboardManager::class.java)?.primaryClip
                        held?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.let { grid.paste(it.toString()) }
                    },
                    size = NessieButtonSize.Compact,
                )
            }
            Spacer(Modifier.weight(1f))
            val more = listOfNotNull(
                grid.linkAt(first)?.let { link ->
                    NessieMenuItem(session.tables("grid.openLink"), NessieIconName.ExternalLink) {
                        runCatching { links.openUri(link) }
                    }
                },
                if (!grid.canEdit) null
                else NessieMenuItem(session.sheets("clear.contents"), NessieIconName.Close, onClick = grid::clear),
            )
            if (more.isNotEmpty()) NessieMoreButton(listOf(more))
        }
    }
}

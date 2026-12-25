package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/** Leaves whatever is being typed written, and opens another sheet. */
internal fun DocsSheetSession.go(index: Int) {
    commit(moving = false)
    open(index)
}

/**
 * Every sheet of the workbook, the hidden ones too, and what can be done to each.
 * The same page lives in ios/Docs/DocsSheetTabs.swift.
 */
@Composable
internal fun DocsSheetTabs(sheet: DocsSheetSession, close: () -> Unit) {
    val session = sheet.page
    val tabs = sheet.layout?.tabs.orEmpty()
    val enabled = !sheet.isMoving
    var renaming by remember { mutableStateOf<DocsSheetTab?>(null) }
    var coloring by remember { mutableStateOf<DocsSheetTab?>(null) }
    var deleting by remember { mutableStateOf<DocsSheetTab?>(null) }
    NessieSection {
        tabs.forEach { tab ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                val icon = if (tab.hidden) NessieIconName.EyeOff else NessieIconName.Spreadsheet
                NessieListRow(
                    tab.name, Modifier.weight(1f),
                    subtitle = if (tab.hidden) session.sheets("tabs.hidden") else null,
                    leading = NessieRowLeading.Icon(icon),
                    accessory = NessieRowAccessory.Check.takeIf { tab.index == sheet.sheet },
                    onClick = {
                        sheet.go(tab.index)
                        close()
                    },
                )
                if (tab.color.isNotEmpty()) TicketColourDot(tab.color)
                if (sheet.canWrite && enabled) {
                    val actions = docsSheetTabActions(
                        sheet, tab, tabs, { renaming = tab }, { coloring = tab }, { deleting = tab },
                    )
                    NessieMoreButton(listOf(actions))
                }
            }
        }
    }
    if (sheet.canWrite) {
        NessiePageMargin {
            NessieButton(session.sheets("tabs.add"), {
                sheet.addSheet()
                close()
            }, icon = NessieIconName.Plus, fullWidth = true, enabled = enabled)
        }
    }
    renaming?.let { tab -> DocsSheetRename(sheet, tab) { renaming = null } }
    coloring?.let { tab ->
        DocsSheetColour(
            session, session.sheets("tabs.color"), tab.color, session.sheets("format.noColor") to "",
            close = { coloring = null },
        ) { sheet.color(tab, it) }
    }
    NessieConfirm(
        isPresented = deleting != null,
        title = session.sheets("tabs.deleteTitle", "name" to deleting?.name.orEmpty()),
        confirmTitle = session.sheets("tabs.delete"),
        cancelTitle = session.sheets("cancel"),
        onConfirm = {
            deleting?.let { sheet.delete(it) }
            deleting = null
        },
        onDismiss = { deleting = null },
        message = session.sheets("tabs.deleteText"),
    )
}

@Composable
private fun DocsSheetRename(sheet: DocsSheetSession, tab: DocsSheetTab, close: () -> Unit) {
    val session = sheet.page
    var name by remember { mutableStateOf(tab.name) }
    val confirm = NessieSheetAction(session.sheets("tabs.renameConfirm"), enabled = name.isNotBlank()) {
        sheet.rename(tab, name.trim())
        close()
    }
    NessieSheet(session.sheets("tabs.rename"), isPresented = true, onClose = close, confirm = confirm) {
        NessiePageMargin {
            NessieFormField(session.sheets("tabs.name"), isRequired = true) {
                NessieTextField(name, { name = it }, session.sheets("tabs.name"))
            }
        }
    }
}

private fun docsSheetTabActions(
    sheet: DocsSheetSession, tab: DocsSheetTab, tabs: List<DocsSheetTab>, rename: () -> Unit, color: () -> Unit,
    delete: () -> Unit,
): List<NessieMenuItem> {
    val session = sheet.page
    val isLastShown = !tab.hidden && tabs.count { !it.hidden } == 1
    return listOf(
        NessieMenuItem(session.sheets("tabs.rename"), NessieIconName.Pencil, onClick = rename),
        NessieMenuItem(session.sheets("tabs.duplicate"), NessieIconName.Copy) { sheet.duplicate(tab) },
        NessieMenuItem(session.sheets("tabs.color"), NessieIconName.Appearance, onClick = color),
        NessieMenuItem(session.sheets("tabs.moveBefore"), enabled = tab.index > 0) { sheet.move(tab, -1) },
        NessieMenuItem(session.sheets("tabs.moveAfter"), enabled = tab.index < tabs.size - 1) {
            sheet.move(tab, 1)
        },
        NessieMenuItem(
            session.sheets(if (tab.hidden) "tabs.show" else "tabs.hide"),
            if (tab.hidden) NessieIconName.Eye else NessieIconName.EyeOff, enabled = !isLastShown,
        ) { sheet.hide(tab, !tab.hidden) },
        NessieMenuItem(
            session.sheets("tabs.delete"), NessieIconName.Trash, destructive = true, enabled = tabs.size > 1,
            onClick = delete,
        ),
    )
}

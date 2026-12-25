package works.nessie.chat

import android.content.ClipboardManager
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** Which of a spreadsheet's own pages is open over it. */
internal enum class DocsSheetPanel { Format, Sort, Filter, Sheets, Size, Details }

/** The most rows, or columns, that can be frozen. */
private const val MOST_FROZEN = 1_000

/**
 * The commands a person reaches for most, under the sheet. The rest is in the menu of the bar above it.
 * The same bar lives in ios/Docs/DocsSheetCommands.swift.
 */
@Composable
internal fun DocsSheetBar(sheet: DocsSheetSession, open: (DocsSheetPanel) -> Unit) {
    val session = sheet.page
    val ready = !sheet.isMoving
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        val each = Modifier.weight(1f)
        if (sheet.canWrite) {
            NessieIconButton(
                NessieIconName.Undo, session.sheets("undo"), { sheet.undo() }, each, enabled = sheet.canUndo,
            )
            NessieIconButton(
                NessieIconName.Redo, session.sheets("redo"), { sheet.redo() }, each, enabled = sheet.canRedo,
            )
            NessieIconButton(
                NessieIconName.TextFormat, session.sheets("format"), { open(DocsSheetPanel.Format) }, each,
                enabled = ready,
            )
            if (ready) {
                val clipboard = LocalContext.current.getSystemService(ClipboardManager::class.java)
                NessieMenu(docsSheetCells(sheet, clipboard, open), session.sheets("cells"), each) {
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = NessieSize.touchTarget),
                        contentAlignment = Alignment.Center,
                    ) { NessieIcon(NessieIconName.Rows, size = NessieIconSize.Lg) }
                }
            } else {
                NessieIconButton(NessieIconName.Rows, session.sheets("cells"), {}, each, enabled = false)
            }
            NessieIconButton(
                NessieIconName.Filter, session.sheets("filter"), { open(DocsSheetPanel.Filter) }, each,
                enabled = ready,
            )
        }
        NessieIconButton(NessieIconName.Search, session.sheets("find.find"), {
            sheet.find = sheet.find.copy(isOpen = !sheet.find.isOpen)
        }, each)
        NessieIconButton(NessieIconName.Layers, session.sheets("sheets"), { open(DocsSheetPanel.Sheets) }, each)
    }
}

/** What can be done to the selected cells, and to the rows and columns they stand in. */
private fun docsSheetCells(
    sheet: DocsSheetSession, clipboard: ClipboardManager?, open: (DocsSheetPanel) -> Unit,
): List<List<NessieMenuItem>> {
    val session = sheet.page
    val selection = sheet.selection
    val hasAllRows = selection.top == 1 && selection.bottom >= sheet.rows
    val hasAllColumns = selection.left == 1 && selection.right >= sheet.columns
    val size = NessieMenuItem(session.sheets("size"), NessieIconName.Ruler) { open(DocsSheetPanel.Size) }
    return listOfNotNull(
        clipboard?.let { docsSheetClipboard(sheet, it) },
        listOf(
            NessieMenuItem(session.sheets("clear.contents"), NessieIconName.Close) { sheet.clear("contents") },
            NessieMenuItem(session.sheets("clear.all")) { sheet.clear("all") },
        ),
        // A whole column is a selection of columns: there is nothing to do to all of its rows.
        docsSheetLines(sheet, DocsSheetAxis.Rows).takeIf { !hasAllRows },
        docsSheetLines(sheet, DocsSheetAxis.Columns).takeIf { !hasAllColumns },
        listOf(size) + docsSheetFreezing(sheet),
    )
}

private fun docsSheetClipboard(sheet: DocsSheetSession, clipboard: ClipboardManager): List<NessieMenuItem> = listOf(
    NessieMenuItem(sheet.page.sheets("copy"), NessieIconName.Copy) {
        sheet.reader.launch { sheet.copy(clipboard, cutting = false) }
    },
    NessieMenuItem(sheet.page.sheets("cut")) {
        sheet.reader.launch { sheet.copy(clipboard, cutting = true) }
    },
    NessieMenuItem(sheet.page.sheets("paste")) { sheet.paste(clipboard) },
)

private fun docsSheetLines(sheet: DocsSheetSession, axis: DocsSheetAxis): List<NessieMenuItem> {
    val session = sheet.page
    val chosen = sheet.lines(axis)
    val count = chosen.last - chosen.first + 1
    val word = axis.word
    // Hidden lines have no place to tap, so they are shown again from a selection that runs over them.
    val hides = sheet.layout?.sizes(axis).orEmpty()
        .any { it.size == 0.0 && it.start <= chosen.last && it.end >= chosen.first }
    return listOfNotNull(
        NessieMenuItem(session.sheetsCount("$word.insertBefore", count), NessieIconName.Plus) {
            sheet.insert(axis, after = false)
        },
        NessieMenuItem(session.sheetsCount("$word.insertAfter", count)) { sheet.insert(axis, after = true) },
        NessieMenuItem(session.sheets("$word.moveBefore"), enabled = chosen.first > 1) { sheet.move(axis, -1) },
        NessieMenuItem(session.sheets("$word.moveAfter")) { sheet.move(axis, 1) },
        NessieMenuItem(session.sheetsCount("$word.hide", count), NessieIconName.EyeOff) {
            sheet.hide(axis, true)
        },
        NessieMenuItem(session.sheets("$word.show"), NessieIconName.Eye) { sheet.hide(axis, false) }
            .takeIf { hides },
        NessieMenuItem(session.sheetsCount("$word.delete", count), NessieIconName.Trash, destructive = true) {
            sheet.delete(axis)
        },
    )
}

private fun docsSheetFreezing(sheet: DocsSheetSession): List<NessieMenuItem> {
    val session = sheet.page
    val last = sheet.selection.last
    val rows = sheet.layout?.frozenRows ?: 0
    val columns = sheet.layout?.frozenColumns ?: 0
    return listOfNotNull(
        NessieMenuItem(
            session.sheets("freeze.rows", "row" to last.row), NessieIconName.Pin, enabled = last.row <= MOST_FROZEN,
        ) { sheet.freeze(last.row, columns) },
        NessieMenuItem(
            session.sheets("freeze.columns", "column" to NessieSheetCell.columnName(last.column)),
            enabled = last.column <= MOST_FROZEN,
        ) { sheet.freeze(rows, last.column) },
        NessieMenuItem(session.sheets("freeze.none")) { sheet.freeze(0, 0) }.takeIf { rows + columns > 0 },
    )
}

/** The height of the selected rows and the width of the selected columns, for whoever does not drag. */
@Composable
internal fun DocsSheetSizes(sheet: DocsSheetSession) {
    DocsSheetSizeField(sheet, "size.height", DocsSheetAxis.Rows)
    DocsSheetSizeField(sheet, "size.width", DocsSheetAxis.Columns)
}

@Composable
private fun DocsSheetSizeField(sheet: DocsSheetSession, key: String, axis: DocsSheetAxis) {
    val session = sheet.page
    var typed by remember {
        val known = sheet.layout
        val first = sheet.lines(axis).first
        val own = known?.sizes(axis)?.firstOrNull { first in it.start..it.end && it.size > 0 }?.size
        val ordinary = if (axis == DocsSheetAxis.Rows) known?.rowSize else known?.columnSize
        mutableStateOf((own ?: ordinary ?: 0.0).toInt().toString())
    }
    val size = typed.toIntOrNull()?.takeIf { it in 8..2_000 }
    NessiePageMargin {
        NessieFormField(session.sheets(key), help = session.sheets("size.help")) {
            NessieTextField(
                typed, { typed = it }, session.sheets(key), hasError = size == null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
    }
    NessiePageMargin {
        NessieButton(
            session.sheets("size.apply"),
            { size?.let { sheet.resize(axis, sheet.lines(axis), it.toDouble()) } },
            fullWidth = true, enabled = size != null && !sheet.isMoving,
        )
    }
}

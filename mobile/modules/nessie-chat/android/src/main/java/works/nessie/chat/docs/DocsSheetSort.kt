package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/** The part of the selection that holds anything. */
internal val DocsSheetSession.sortable: NessieSheetRange
    get() = DocsSheetRules.used(selection, layout?.usedRows ?: 1, layout?.usedColumns ?: 1)

/**
 * Sorting the selected block by one column or several, as the web's dialog does it.
 * The same page lives in ios/Docs/DocsSheetSort.swift.
 */
@Composable
internal fun DocsSheetSort(sheet: DocsSheetSession, close: () -> Unit) {
    val session = sheet.page
    val range = remember { sheet.sortable }
    val isOneCell = remember { sheet.selection.isOneCell }
    var hasHeader by remember { mutableStateOf(true) }
    var keys by remember { mutableStateOf(listOf(DocsSheetSortKey(range.left))) }
    LaunchedEffect(Unit) { sheet.readHeadings(range) }
    val confirm = NessieSheetAction(session.sheets("sort.apply"), enabled = !isOneCell && !sheet.isMoving) {
        sheet.sort(range, keys, hasHeader)
        close()
    }
    NessieSheet(session.sheets("panel.sort"), isPresented = true, onClose = close, confirm = confirm) {
        if (isOneCell) {
            NessiePageMargin { NessieNotice(session.sheets("sort.oneCell"), tone = NessieTone.Warning) }
            return@NessieSheet
        }
        NessieSwitchRow(session.sheets("sort.header"), hasHeader, { hasHeader = it })
        val columns = (range.left..minOf(range.right, range.left + DOCS_SHEET_NAMED_COLUMNS - 1)).map { column ->
            val letters = sheet.letters(column)
            val heading = if (hasHeader) sheet.heading(column, range) else letters
            NessieOption(column, if (heading == letters) letters else "$heading ($letters)")
        }
        keys.forEachIndexed { place, key ->
            fun change(next: DocsSheetSortKey) {
                keys = keys.toMutableList().also { it[place] = next }
            }
            NessiePageMargin {
                NessieFormField(session.sheets(if (place == 0) "sort.by" else "sort.then")) {
                    NessieSelect(session.sheets("sort.by"), key.column, { change(key.copy(column = it)) }, columns)
                }
            }
            NessiePageMargin {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    NessieSegmentedControl(
                        session.sheets("sort.direction"), key.isDescending, { change(key.copy(isDescending = it)) },
                        listOf(
                            NessieOption(false, session.sheets("sort.up")),
                            NessieOption(true, session.sheets("sort.down")),
                        ),
                        Modifier.weight(1f),
                    )
                    if (keys.size > 1) {
                        NessieIconButton(
                            NessieIconName.Trash, session.sheets("sort.remove", "number" to place + 1),
                            { keys = keys.filterIndexed { index, _ -> index != place } },
                        )
                    }
                }
            }
        }
        if (keys.size <= range.right - range.left) {
            NessiePageMargin {
                NessieButton(session.sheets("sort.add"), {
                    val used = keys.map { it.column }
                    val next = (range.left..range.right).firstOrNull { it !in used } ?: range.left
                    keys = keys + DocsSheetSortKey(next)
                }, icon = NessieIconName.Plus, fullWidth = true)
            }
        }
        NessiePageMargin {
            NessieText(
                session.sheets("sort.formulas"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
    }
}

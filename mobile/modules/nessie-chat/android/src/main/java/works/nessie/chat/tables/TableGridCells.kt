package works.nessie.chat

import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieSheetLook
import works.nessie.ui.NessieSheetValue

private val gridLook = NessieSheetLook(level = NessieSheetLook.Level.Middle)

/** What a cell of the grid shows: a box for Yes/No, ticked for yes and empty for no and for never set, a
 * label for a choice, a link, figures at the end of their cell (`GridCellView.tsx` on the web). An empty
 * cell of any other type is empty. The same rules live in ios/Tables/TableGridCells.swift. */
internal fun PageSession.tableGridCell(
    column: TableColumn, value: TableCell, isMarked: Boolean, isPending: Boolean,
): NessieSheetValue? {
    val type = column.style.type
    if (type == TableColumnType.BOOLEAN) {
        val isOn = value.isOn == true
        val words = tablesYesNo
        return NessieSheetValue(
            if (isOn) words.yes else words.noWord, NessieSheetValue.Kind.Check, look = gridLook, isMarked = isMarked,
            isPending = isPending, isOn = isOn,
        )
    }
    val text = tableCell(column.style, value)
    if (text.isEmpty()) return if (isMarked) NessieSheetValue("", look = gridLook, isMarked = true) else null
    val kind = when (type) {
        TableColumnType.DECIMAL, TableColumnType.INTEGER -> NessieSheetValue.Kind.Number
        TableColumnType.CHOICE -> NessieSheetValue.Kind.Choice
        TableColumnType.EMAIL, TableColumnType.URL -> NessieSheetValue.Kind.Link
        else -> NessieSheetValue.Kind.Text
    }
    val line = if (type == TableColumnType.MULTILINE) text.lineSequence().firstOrNull { it.isNotEmpty() }.orEmpty()
    else text
    return NessieSheetValue(line, kind, look = gridLook, isMarked = isMarked, isPending = isPending)
}

/** What kind of values a column holds, over its name. */
internal val TableColumnType.icon: NessieIconName
    get() = when (this) {
        TableColumnType.TEXT -> NessieIconName.TextBlock
        TableColumnType.MULTILINE -> NessieIconName.Note
        TableColumnType.DECIMAL, TableColumnType.INTEGER -> NessieIconName.Channel
        TableColumnType.BOOLEAN -> NessieIconName.SquareCheck
        TableColumnType.DATE -> NessieIconName.Calendar
        TableColumnType.INSTANT -> NessieIconName.CalendarClock
        TableColumnType.CHOICE -> NessieIconName.List
        TableColumnType.EMAIL -> NessieIconName.Mail
        TableColumnType.URL -> NessieIconName.Link
        TableColumnType.PHONE -> NessieIconName.Phone
    }

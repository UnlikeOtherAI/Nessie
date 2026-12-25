package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import java.util.Locale
import works.nessie.ui.NessieFormulaLine
import works.nessie.ui.NessieRadius
import works.nessie.ui.NessieSheetAxis
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetEdge
import works.nessie.ui.NessieSheetGrid
import works.nessie.ui.NessieSheetLabels
import works.nessie.ui.NessieSheetLook
import works.nessie.ui.NessieSheetPerson
import works.nessie.ui.NessieSheetRange
import works.nessie.ui.NessieSheetRun
import works.nessie.ui.NessieSheetValue
import works.nessie.ui.NessieSize

internal val sheetLabels = NessieSheetLabels(
    empty = "Empty", row = "Row", column = "Column", all = "Select everything", formula = "Formula",
    content = "Content of the cell", confirm = "Confirm", cancel = "Cancel",
    extendUp = "Shrink selection by a row", extendDown = "Extend selection down",
    extendLeft = "Shrink selection by a column", extendRight = "Extend selection right",
)

private val headings = listOf("Client", "Quantity", "Price", "Total", "Paid")
private val clients = listOf("Brightwater", "Northgate", "Harbour & Co", "Fernhill")
private val anna = NessieSheetPerson(
    "anna", "Anna", Color(0xFFCC3380), NessieSheetRange(NessieSheetCell(7, 2)), draft = "12",
)

private fun sheetValue(cell: NessieSheetCell): NessieSheetValue? {
    if (cell.column > headings.size) return null
    if (cell.row == 1) {
        val look = NessieSheetLook(
            bold = true, fill = Color(0xFFDBEDFC), bottom = NessieSheetEdge(NessieSheetEdge.Style.Medium),
        )
        return NessieSheetValue(headings[cell.column - 1], look = look)
    }
    val quantity = cell.row * 7 % 24 + 1
    val number = NessieSheetValue.Kind.Number
    return when (cell.column) {
        1 -> NessieSheetValue(clients[cell.row % clients.size])
        2 -> NessieSheetValue(quantity.toString(), number)
        3 -> NessieSheetValue("£12.50", number)
        4 -> NessieSheetValue(
            String.format(Locale.UK, "£%.2f", quantity * 12.5), number,
            formula = "=B${cell.row}*C${cell.row}", look = NessieSheetLook(bold = true),
        )
        else -> NessieSheetValue(if (cell.row % 3 == 0) "TRUE" else "FALSE", NessieSheetValue.Kind.Boolean)
    }
}

/** Ten thousand rows of made-up orders. The heading row stays in place, and Anna is in the sheet too. */
@Composable
internal fun SheetExample() {
    var selection by remember { mutableStateOf(NessieSheetRange(3, 2, 5, 3)) }
    var typed by remember { mutableStateOf(emptyMap<NessieSheetCell, String>()) }
    var draft by remember { mutableStateOf("") }
    var isEditing by remember { mutableStateOf(false) }
    var widths by remember { mutableStateOf(listOf(NessieSheetRun(1, 1, 132.0))) }
    val value = { cell: NessieSheetCell ->
        val text = typed[cell]
        if (text == null) sheetValue(cell) else NessieSheetValue(
            text,
            if (text.toDoubleOrNull() == null) NessieSheetValue.Kind.Text else NessieSheetValue.Kind.Number,
            isPending = true,
        )
    }
    Column(Modifier.clip(RoundedCornerShape(NessieRadius.lg))) {
        NessieFormulaLine(
            cell = selection.name, value = draft, onValueChange = { draft = it },
            isEditing = isEditing, onEditingChange = { isEditing = it }, labels = sheetLabels,
            onConfirm = { typed = typed + (selection.first to draft); isEditing = false },
            onCancel = { draft = value(selection.first)?.text.orEmpty(); isEditing = false },
        )
        NessieSheetGrid(
            rows = NessieSheetAxis(10_000, 28.0, frozen = 1),
            columns = NessieSheetAxis(40, 92.0, widths),
            labels = sheetLabels,
            selection = selection,
            onSelect = {
                selection = it
                draft = value(it.first)?.text.orEmpty()
                isEditing = false
            },
            value = value,
            modifier = Modifier.height(NessieSize.workflowHeight),
            people = listOf(anna),
            onEdit = { isEditing = true },
            onResize = { columns, width ->
                widths = widths.filter { it.start !in columns } + NessieSheetRun(columns.first, columns.last, width)
            },
        )
    }
}

/** The formula line at rest, after a refusal, and for someone who may only read. */
@Composable
internal fun FormulaLineExample() {
    var first by remember { mutableStateOf("=SUM(B2:B40)") }
    var second by remember { mutableStateOf("=SUM(B2:B") }
    var isEditing by remember { mutableStateOf(false) }
    NessieFormulaLine(
        cell = "D41", value = first, onValueChange = { first = it }, isEditing = isEditing,
        onEditingChange = { isEditing = it }, labels = sheetLabels,
        onConfirm = { isEditing = false }, onCancel = { isEditing = false },
    )
    NessieFormulaLine(
        cell = "E3", value = second, onValueChange = { second = it }, isEditing = false, onEditingChange = {},
        labels = sheetLabels, onConfirm = {}, onCancel = {}, error = "This formula is not complete.",
    )
    NessieFormulaLine(
        cell = "A1", value = "Only to read", onValueChange = {}, isEditing = false, onEditingChange = {},
        labels = sheetLabels, onConfirm = {}, onCancel = {}, canEdit = false,
    )
}

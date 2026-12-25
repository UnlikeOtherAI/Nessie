package works.nessie.ui.gallery

import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRadius
import works.nessie.ui.NessieSheetAxis
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetEditor
import works.nessie.ui.NessieSheetGrid
import works.nessie.ui.NessieSheetLook
import works.nessie.ui.NessieSheetRange
import works.nessie.ui.NessieSheetRecords
import works.nessie.ui.NessieSheetRun
import works.nessie.ui.NessieSheetValue
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextField

private const val ROWS = 24
private val recordHeadings = listOf(
    NessieSheetRecords.Heading("Client", NessieIconName.TextBlock, NessieIconName.ArrowUp),
    NessieSheetRecords.Heading("Stage", NessieIconName.List),
    NessieSheetRecords.Heading("Quantity", NessieIconName.Channel),
    NessieSheetRecords.Heading("Paid", NessieIconName.SquareCheck),
    NessieSheetRecords.Heading("Email", NessieIconName.Mail),
)
private val recordClients = listOf("Brightwater", "Fernhill", "Harbour & Company of Northgate", "Northgate")
private val recordStages = listOf("New", "Won", "Waiting for an answer")

private fun <T> Set<T>.toggled(item: T): Set<T> = if (item in this) this - item else this + item

/**
 * The sheet grid as a table of records: named columns with a menu each, rows to tick, totals under them and a
 * field over the cell that is being changed. One quantity was refused, and says so under its field.
 */
@Composable
internal fun RecordsExample() {
    var selection by remember { mutableStateOf(NessieSheetRange(NessieSheetCell(3, 3))) }
    var edited by remember { mutableStateOf<NessieSheetCell?>(NessieSheetCell(3, 3)) }
    var text by remember { mutableStateOf("a dozen") }
    var typed by remember { mutableStateOf(emptyMap<NessieSheetCell, String>()) }
    var paid by remember { mutableStateOf(setOf(1, 4)) }
    var ticked by remember { mutableStateOf(setOf(2)) }
    var menu by remember { mutableStateOf<String?>(null) }
    var widths by remember { mutableStateOf(listOf(NessieSheetRun(1, 1, 150.0))) }
    val middle = NessieSheetLook(level = NessieSheetLook.Level.Middle)
    val value = { cell: NessieSheetCell ->
        when (cell.column) {
            1 -> NessieSheetValue(recordClients[cell.row % recordClients.size], look = middle)
            2 -> NessieSheetValue(
                recordStages[cell.row % recordStages.size], NessieSheetValue.Kind.Choice, look = middle,
                isMarked = cell.row == 5,
            )
            3 -> NessieSheetValue(
                typed[cell] ?: (cell.row * 7 % 24 + 1).toString(), NessieSheetValue.Kind.Number, look = middle,
            )
            4 -> NessieSheetValue(
                if (cell.row in paid) "Yes" else "No", NessieSheetValue.Kind.Check, isOn = cell.row in paid,
            )
            else -> NessieSheetValue("orders@example.com", NessieSheetValue.Kind.Link, look = middle)
        }
    }
    val records = NessieSheetRecords(
        headings = recordHeadings,
        labels = NessieSheetRecords.Labels(tick = "Tick row", tickAll = "Tick every row", footing = "Total"),
        onHeading = { menu = recordHeadings[it - 1].name },
        footings = listOf(
            NessieSheetRecords.Footing("Filled", "24"), NessieSheetRecords.Footing(),
            NessieSheetRecords.Footing("Sum", "1,284"), NessieSheetRecords.Footing(), NessieSheetRecords.Footing(),
        ),
        ticks = when (ticked.size) {
            0 -> NessieSheetRecords.Ticks.None
            ROWS -> NessieSheetRecords.Ticks.All
            else -> NessieSheetRecords.Ticks.Some
        },
        isTicked = { it in ticked },
        onTick = { row ->
            ticked = if (row != null) ticked.toggled(row) else if (ticked.isEmpty()) (1..ROWS).toSet() else emptySet()
        },
        onFooting = { menu = recordHeadings[it - 1].name },
    )
    val editor = edited?.let { cell ->
        val isNumber = text.toDoubleOrNull() != null
        NessieSheetEditor(cell, if (isNumber) null else "This column takes numbers.") {
            NessieTextField(text, { text = it }, "Quantity", hasError = !isNumber, onSubmit = {
                if (isNumber) {
                    typed = typed + (cell to text)
                    edited = null
                }
            })
        }
    }
    NessieSheetGrid(
        rows = NessieSheetAxis(ROWS, NessieSize.touchTarget.value.toDouble()),
        columns = NessieSheetAxis(recordHeadings.size, 130.0, widths, frozen = 1),
        labels = sheetLabels,
        selection = selection,
        onSelect = { selection = it; edited = null },
        value = value,
        modifier = Modifier.height(NessieSize.workflowHeight).clip(RoundedCornerShape(NessieRadius.lg)),
        onEdit = { cell ->
            if (cell.column == 4) paid = paid.toggled(cell.row)
            if (cell.column == 3) {
                text = value(cell).text
                edited = cell
            }
        },
        onResize = { columns, width ->
            widths = widths.filter { it.start !in columns } + NessieSheetRun(columns.first, columns.last, width)
        },
        records = records,
        editor = editor,
    )
    menu?.let { NessieText("The menu of $it") }
}

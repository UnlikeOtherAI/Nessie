package works.nessie.ui.gallery

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import works.nessie.ui.NessieCalendarGrid
import works.nessie.ui.NessieDayGrid
import works.nessie.ui.NessieGauge
import works.nessie.ui.NessieSparkline
import works.nessie.ui.NessieText
import works.nessie.ui.NessieWorkflowCanvas
import works.nessie.ui.NessieWorkflowNode

@Composable
internal fun ChartsPage() {
    var event by remember { mutableStateOf("") }
    Specimen("NessieSheetGrid", "A spreadsheet of ten thousand rows. Only what is on the screen is drawn.") {
        SheetExample()
    }
    Specimen("NessieSheetGrid", "With records: named columns, ticks, totals and a field over the cell being changed.") {
        RecordsExample()
    }
    Specimen("NessieFormulaLine", "The cell and what is in it: to edit, refused, and only to read.") {
        FormulaLineExample()
    }
    Specimen("NessieWorkflowCanvas", "Read a workflow without moving steps.") {
        NessieWorkflowCanvas(
            nodes = listOf(NessieWorkflowNode("run", Offset.Zero, "Check deliveries", output = false)),
            links = emptyList(), labels = workflowLabels, onSelect = {}, onLink = {},
        )
    }
    DiagramSpecimens()
    Specimen("NessieCalendarGrid", "Shared hours, selectable overlapping events and availability.") {
        NessieCalendarGrid(calendarTicks, calendarLanes { event = it })
        if (event.isNotEmpty()) NessieText(event)
    }
    Specimen("NessieCalendarGrid", "Blocks with a title name themselves where there is room.") {
        NessieCalendarGrid(weekTicks, weekLanes { event = it })
    }
    var day by remember { mutableStateOf(11) }
    Specimen("NessieDayGrid", "A month to look over. Days wide enough name what is on them.") {
        NessieDayGrid(weekdays, monthDays, day, { day = it })
    }
    Specimen("NessieDayGrid", "One week, to choose the day shown under it.") {
        NessieDayGrid(weekdays, monthDays.subList(7, 14), day - 7, { day = it + 7 })
    }
    Specimen("NessieSeriesChart", "Columns, lines and areas on one scale. A press reads a place.") {
        SeriesChartSpecimen()
    }
    Specimen("NessieSparkline", "The run of one number, under its figure.") {
        NessieSparkline("Closed this week: 4 to 6", trendValues.map { it.second.toDouble() })
    }
    Specimen("NessieDonutChart", "Parts of a whole, each named with its value.") { DonutChartSpecimen() }
    Specimen("NessieGauge", "A share of a target.") {
        NessieGauge("72 percent of target", 0.72, "72", "of 100")
    }
    Specimen("NessieScatterChart", "Two measures against each other.") { ScatterChartSpecimen() }
    Specimen("NessieBarRows", "Horizontal bars with their values, also below zero and grouped.") {
        BarRowsSpecimen()
    }
    Specimen("NessieArrangeGrid", "Tiles a person moves and resizes, by drag or from the menu.", bleeds = true) {
        ArrangeGridSpecimen()
    }
}

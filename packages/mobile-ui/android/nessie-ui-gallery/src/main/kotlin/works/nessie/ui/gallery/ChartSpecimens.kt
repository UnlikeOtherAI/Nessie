package works.nessie.ui.gallery

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieArrangeGrid
import works.nessie.ui.NessieArrangeItem
import works.nessie.ui.NessieArrangeLabels
import works.nessie.ui.NessieArrangeLayout
import works.nessie.ui.NessieBarRows
import works.nessie.ui.NessieCard
import works.nessie.ui.NessieCardHeader
import works.nessie.ui.NessieChartSeries
import works.nessie.ui.NessieChartSlice
import works.nessie.ui.NessieChartTone
import works.nessie.ui.NessieDonutChart
import works.nessie.ui.NessieScatterChart
import works.nessie.ui.NessieScatterPoint
import works.nessie.ui.NessieSeriesChart
import works.nessie.ui.NessieSeriesCurve
import works.nessie.ui.NessieSeriesShape

private val months = listOf("May", "June", "July", "August")
private val team = listOf(
    NessieChartSeries("Opened", NessieChartTone.Series(0), listOf(12.0, 18.0, null, 15.0)),
    NessieChartSeries("Closed", NessieChartTone.Series(1), listOf(9.0, 14.0, 16.0, 19.0)),
)

@Composable
internal fun SeriesChartSpecimen() {
    NessieSeriesChart("Tickets by month", months, team)
    NessieSeriesChart(
        "Tickets over time", months, team, shape = NessieSeriesShape.Line, curve = NessieSeriesCurve.Smooth,
    )
    NessieSeriesChart("Tickets stacked", months, team, shape = NessieSeriesShape.Area, stacked = true)
}

@Composable
internal fun DonutChartSpecimen() {
    NessieDonutChart(
        "Plans",
        listOf(
            NessieChartSlice("Team", 60.0, "60 · 60%", NessieChartTone.Series(0)),
            NessieChartSlice("Personal", 30.0, "30 · 30%", NessieChartTone.Series(1)),
            NessieChartSlice("Other", 10.0, "10 · 10%", NessieChartTone.Other),
        ),
        total = "100", totalCaption = "Total",
    )
}

@Composable
internal fun ScatterChartSpecimen() {
    NessieScatterChart(
        "Effort and value",
        listOf(
            NessieScatterPoint("Invoices", 2.0, 8.0),
            NessieScatterPoint("Reports", 5.0, 3.0),
            NessieScatterPoint("Imports", 8.0, 9.0),
        ),
        acrossTitle = "Effort", upwardTitle = "Value",
    )
}

@Composable
internal fun BarRowsSpecimen() {
    NessieBarRows(
        listOf("Brightwater Ltd", "Northwind Trading"),
        listOf(NessieChartSeries("Balance", NessieChartTone.Series(0), listOf(420.0, -180.0))),
    )
    NessieBarRows(months, team)
}

@Composable
internal fun ArrangeGridSpecimen() {
    var items by remember {
        mutableStateOf(
            listOf(
                NessieArrangeItem("open", "Open", column = 0, row = 0, width = 6, height = 4, minWidth = 3),
                NessieArrangeItem("closed", "Closed", column = 6, row = 0, width = 6, height = 4, minWidth = 3),
                NessieArrangeItem("trend", "Trend", column = 0, row = 4, width = 12, height = 5, minWidth = 4),
            ),
        )
    }
    NessieArrangeGrid(
        layouts = listOf(
            NessieArrangeLayout(0.dp, 12, items, oneColumn = true),
            NessieArrangeLayout(600.dp, 12, items),
        ),
        isEditing = true,
        labels = NessieArrangeLabels(
            "Move", "Resize", "Move up", "Move down", "Move left", "Move right", "Wider", "Narrower", "Taller",
            "Shorter",
        ),
        onChange = { _, next -> items = next },
    ) { id ->
        NessieCard { NessieCardHeader(items.firstOrNull { it.id == id }?.title ?: id) }
    }
}

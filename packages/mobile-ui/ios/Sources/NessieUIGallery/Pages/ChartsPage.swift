import NessieUI
import SwiftUI

struct ChartsPage: View {
  @State private var event = ""
  @State private var day = 11

  var body: some View {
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
        nodes: [NessieWorkflowNode(id: "run", position: .zero, title: "Check deliveries", output: false)],
        links: [], labels: workflowLabels, onSelect: { _ in }, onLink: { _ in }
      )
    }
    DiagramSpecimens()
    Specimen("NessieCalendarGrid", "Shared hours, selectable overlapping events and availability.") {
      NessieCalendarGrid(ticks: calendarTicks, lanes: calendarLanes { event = $0 })
      if !event.isEmpty { Text(event).nessieText(.captionStrong) }
    }
    Specimen("NessieCalendarGrid", "Blocks with a title name themselves where there is room.") {
      NessieCalendarGrid(ticks: weekTicks, lanes: weekLanes { event = $0 })
    }
    Specimen("NessieDayGrid", "A month to look over. Days wide enough name what is on them.") {
      NessieDayGrid(weekdays: weekdays, days: monthDays, selection: day) { day = $0 }
    }
    Specimen("NessieDayGrid", "One week, to choose the day shown under it.") {
      NessieDayGrid(weekdays: weekdays, days: Array(monthDays[7..<14]), selection: day - 7) { day = $0 + 7 }
    }
    Specimen("NessieSeriesChart", "Columns, lines and areas on one scale. A press reads a place.") {
      SeriesChartSpecimen()
    }
    Specimen("NessieSparkline", "The run of one number, under its figure.") {
      NessieSparkline("Closed this week: 4 to 6", values: trendValues.map { Double($0.1) })
    }
    Specimen("NessieDonutChart", "Parts of a whole, each named with its value.") {
      DonutChartSpecimen()
    }
    Specimen("NessieGauge", "A share of a target.") {
      NessieGauge("72 percent of target", ratio: 0.72, value: "72", caption: "of 100")
    }
    Specimen("NessieScatterChart", "Two measures against each other.") {
      ScatterChartSpecimen()
    }
    Specimen("NessieBarRows", "Horizontal bars with their values, also below zero and grouped.") {
      BarRowsSpecimen()
    }
    Specimen("NessieArrangeGrid", "Tiles a person moves and resizes, by drag or from the menu.", bleeds: true) {
      ArrangeGridSpecimen()
    }
  }
}

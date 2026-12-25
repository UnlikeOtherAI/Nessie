import NessieUI
import SwiftUI

private let months = ["May", "June", "July", "August"]
private let team = [
  NessieChartSeries("Opened", tone: .series(0), values: [12, 18, nil, 15]),
  NessieChartSeries("Closed", tone: .series(1), values: [9, 14, 16, 19])
]

struct SeriesChartSpecimen: View {
  var body: some View {
    NessieSeriesChart("Tickets by month", categories: months, series: team)
    NessieSeriesChart("Tickets over time", categories: months, series: team, shape: .line, curve: .smooth)
    NessieSeriesChart("Tickets stacked", categories: months, series: team, shape: .area, stacked: true)
  }
}

struct DonutChartSpecimen: View {
  var body: some View {
    NessieDonutChart(
      "Plans",
      slices: [
        NessieChartSlice("Team", value: 60, text: "60 · 60%", tone: .series(0)),
        NessieChartSlice("Personal", value: 30, text: "30 · 30%", tone: .series(1)),
        NessieChartSlice("Other", value: 10, text: "10 · 10%", tone: .other)
      ],
      total: "100", totalCaption: "Total")
  }
}

struct ScatterChartSpecimen: View {
  var body: some View {
    NessieScatterChart(
      "Effort and value",
      points: [
        NessieScatterPoint("Invoices", across: 2, upward: 8),
        NessieScatterPoint("Reports", across: 5, upward: 3),
        NessieScatterPoint("Imports", across: 8, upward: 9)
      ],
      acrossTitle: "Effort", upwardTitle: "Value")
  }
}

struct BarRowsSpecimen: View {
  var body: some View {
    NessieBarRows(
      categories: ["Brightwater Ltd", "Northwind Trading"],
      series: [NessieChartSeries("Balance", tone: .series(0), values: [420, -180])])
    NessieBarRows(categories: months, series: team)
  }
}

struct ArrangeGridSpecimen: View {
  @State private var items = [
    NessieArrangeItem(id: "open", title: "Open", column: 0, row: 0, width: 6, height: 4, minWidth: 3),
    NessieArrangeItem(id: "closed", title: "Closed", column: 6, row: 0, width: 6, height: 4, minWidth: 3),
    NessieArrangeItem(id: "trend", title: "Trend", column: 0, row: 4, width: 12, height: 5, minWidth: 4)
  ]

  var body: some View {
    NessieArrangeGrid(
      layouts: [
        NessieArrangeLayout(minWidth: 0, columns: 12, oneColumn: true, items: items),
        NessieArrangeLayout(minWidth: 600, columns: 12, items: items)
      ],
      isEditing: true,
      labels: NessieArrangeLabels(
        move: "Move", resize: "Resize", moveUp: "Move up", moveDown: "Move down", moveLeft: "Move left",
        moveRight: "Move right", wider: "Wider", narrower: "Narrower", taller: "Taller", shorter: "Shorter"),
      onChange: { _, next in items = next },
      content: { id in
        NessieCard { NessieCardHeader(items.first { $0.id == id }?.title ?? id) }
      })
  }
}

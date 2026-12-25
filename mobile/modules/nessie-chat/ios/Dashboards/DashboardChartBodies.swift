import NessieUI
import SwiftUI

// The chart widgets: the design system's charts, then the same values as words where the chart does not say them.

/// One mark's colour: the author's tone where it says something about state, the first series colour otherwise.
func dashboardMarkTone(_ name: String) -> NessieChartTone {
  let tone = NessieTone(rawValue: name) ?? .neutral
  return tone == .neutral || tone == .accent ? .series(0) : .status(tone)
}

/// A readable list beside or instead of a chart: the first few entries, the rest on request.
struct DashboardEntryList<Entry: View>: View {
  let count: Int
  /// The list only says what the chart above it draws.
  var besideChart = false
  @ViewBuilder let entry: (Int) -> Entry

  @Environment(\.dashboardPreview) private var preview
  @State private var expanded = false

  var body: some View {
    let few = preview ? (besideChart ? 0 : 3) : dashboardRowPreview
    let visible = expanded ? count : min(count, few)
    ForEach(0..<visible, id: \.self) { entry($0) }
    if count > visible, !preview {
      NessieLink(dashboardsText("moreRows", ["count": String(count - visible)])) { expanded = true }
    }
  }
}

struct DashboardTimeseriesBody: View {
  let definition: DashboardDefinition
  let dataset: DashboardDataset
  let axis: String
  let series: [DashboardSeries]

  var body: some View {
    let lines = series.enumerated().map { index, line in
      NessieChartSeries(
        line.label,
        tone: series.count == 1 ? dashboardMarkTone(definition.presentation.tone) : .series(index),
        values: dataset.rows.map { $0[line.key]?.dashboardNumber })
    }
    let scale = lines.flatMap(\.values).compactMap { $0.map(abs) }.max() ?? 0
    NessieSeriesChart(
      definition.presentation.title,
      categories: dataset.rows.map { dashboardAxisText($0[axis]) },
      series: lines,
      shape: NessieSeriesShape(dashboard: definition.shape), curve: NessieSeriesCurve(dashboard: definition.curve),
      stacked: definition.stacked,
      format: { dashboardNumberText($0, definition.format) },
      axisFormat: { dashboardAxisNumber($0, definition.format, scale: scale) })
    // Newest first: the list answers "what is it now" before "what was it".
    let rows = Array(dataset.rows.reversed())
    DashboardEntryList(count: rows.count, besideChart: true) { index in
      NessieDataRow(
        dashboardAxisText(rows[index][axis]),
        cells: series.map { NessieDataCell($0.label, dashboardCellText(rows[index][$0.key], definition.format)) })
    }
  }
}

extension NessieSeriesShape {
  init(dashboard name: String) {
    switch name {
    case "line": self = .line
    case "area": self = .area
    default: self = .column
    }
  }
}

extension NessieSeriesCurve {
  init(dashboard name: String) {
    switch name {
    case "monotone": self = .smooth
    case "step": self = .step
    default: self = .linear
    }
  }
}

/// Horizontal bars write every value out themselves; columns have the same values listed under them.
struct DashboardBarBody: View {
  let definition: DashboardDefinition
  let dataset: DashboardDataset
  let binding: DashboardCategoryBinding
  let horizontal: Bool

  @Environment(\.dashboardPreview) private var preview
  @State private var expanded = false

  var body: some View {
    let rows = Array(dashboardCategories(dataset, binding).prefix(binding.limit))
    if horizontal {
      let few = preview ? 3 : dashboardRowPreview
      let visible = expanded ? rows : Array(rows.prefix(few))
      NessieBarRows(
        categories: visible.map(\.name), series: lines(visible), stacked: definition.stacked,
        format: { dashboardNumberText($0, definition.format) })
      if rows.count > visible.count, !preview {
        NessieLink(dashboardsText("moreRows", ["count": String(rows.count - visible.count)])) { expanded = true }
      }
    } else {
      let lines = lines(rows)
      let scale = lines.flatMap(\.values).compactMap { $0.map(abs) }.max() ?? 0
      NessieSeriesChart(
        definition.presentation.title, categories: rows.map(\.name), series: lines,
        stacked: definition.stacked,
        format: { dashboardNumberText($0, definition.format) },
        axisFormat: { dashboardAxisNumber($0, definition.format, scale: scale) })
      DashboardEntryList(count: rows.count, besideChart: true) { index in
        NessieDataRow(
          rows[index].name,
          cells: binding.series.map { series in
            NessieDataCell(
              series.label,
              rows[index].values[series.key].map { dashboardNumberText($0, definition.format) } ?? "—")
          })
      }
    }
  }

  private func lines(_ rows: [DashboardCategory]) -> [NessieChartSeries] {
    binding.series.enumerated().map { index, line in
      NessieChartSeries(
        line.label,
        tone: binding.series.count == 1 ? dashboardMarkTone(definition.presentation.tone) : .series(index),
        values: rows.map { $0.values[line.key] })
    }
  }
}

/// The most slices a ring tells apart before the rest fold together, as on the web.
private let dashboardSliceLimit = 8

struct DashboardDonutBody: View {
  let definition: DashboardDefinition
  let dataset: DashboardDataset
  let binding: DashboardCategoryBinding

  /// Past eight, the smallest slices fold into one neutral "Other".
  private var slices: [(name: String, amount: Double)] {
    let key = binding.series.first?.key ?? ""
    let ranked = dashboardCategories(dataset, binding)
      .map { (name: $0.name, amount: $0.values[key] ?? 0) }
      .filter { $0.amount > 0 }
      .prefix(binding.limit)
    guard ranked.count > dashboardSliceLimit else { return Array(ranked) }
    let kept = Array(ranked.prefix(dashboardSliceLimit - 1))
    let folded = ranked.dropFirst(dashboardSliceLimit - 1).reduce(0) { $0 + $1.amount }
    return kept + [(name: dashboardsText("other"), amount: folded)]
  }

  var body: some View {
    let slices = slices
    let total = slices.reduce(0) { $0 + $1.amount }
    if slices.isEmpty {
      DashboardPlaceholder(title: dashboardsText("noPositiveValues"))
    } else {
      let isFolded = slices.count == dashboardSliceLimit && slices.last?.name == dashboardsText("other")
      NessieDonutChart(
        definition.presentation.title,
        slices: slices.enumerated().map { index, slice in
          let share = dashboardNumberText(
            slice.amount / total, DashboardNumberFormat(kind: "percent", precision: 0))
          return NessieChartSlice(
            slice.name, value: slice.amount,
            text: dashboardNumberText(slice.amount, definition.format) + " · " + share,
            tone: isFolded && index == slices.count - 1 ? .other : .series(index))
        },
        total: dashboardNumberText(total, definition.format), totalCaption: dashboardsText("total"))
    }
  }
}

struct DashboardGaugeBody: View {
  let definition: DashboardDefinition
  let dataset: DashboardDataset
  let value: String
  let target: String

  private func share(of current: Double?, in goal: Double?) -> Double? {
    guard let current, let goal, goal > 0 else { return nil }
    return max(0, min(current / goal, 1))
  }

  var body: some View {
    let row = dataset.rows.last
    let current = row?[value]?.dashboardNumber
    let goal = row?[target]?.dashboardNumber
    let ratio = share(of: current, in: goal)
    let caption = goal.map { dashboardsText("ofValue", ["value": dashboardNumberText($0, definition.format)]) }
    let share = ratio.map { dashboardNumberText($0, DashboardNumberFormat(kind: "percent", precision: 0)) }
    NessieGauge(
      ratio.map { dashboardsText("percentOfTarget", ["percent": String(Int(($0 * 100).rounded()))]) }
        ?? dashboardsText("noPositiveTarget"),
      ratio: ratio, value: current.map { dashboardNumberText($0, definition.format) } ?? "—",
      caption: caption ?? dashboardsText("noTarget"),
      tone: dashboardMarkTone(definition.presentation.tone))
    if let share {
      Text(dashboardsText("targetProgress", ["percent": share])).nessieText(.caption, .inkMuted)
    }
  }
}

struct DashboardScatterBody: View {
  let definition: DashboardDefinition
  let dataset: DashboardDataset
  let across: String
  let upward: String
  let label: String?

  var body: some View {
    let points = dataset.rows.filter { $0[across]?.dashboardNumber != nil && $0[upward]?.dashboardNumber != nil }
    let acrossScale = points.compactMap { $0[across]?.dashboardNumber.map(abs) }.max() ?? 0
    let upwardScale = points.compactMap { $0[upward]?.dashboardNumber.map(abs) }.max() ?? 0
    NessieScatterChart(
      definition.presentation.title,
      points: points.enumerated().map { index, row in
        NessieScatterPoint(
          name(row, index),
          across: row[across]?.dashboardNumber ?? 0, upward: row[upward]?.dashboardNumber ?? 0)
      },
      acrossTitle: dataset.column(across)?.label ?? across, upwardTitle: dataset.column(upward)?.label ?? upward,
      tone: dashboardMarkTone(definition.presentation.tone),
      acrossFormat: { dashboardAxisNumber($0, definition.format, scale: acrossScale) },
      upwardFormat: { dashboardAxisNumber($0, definition.format, scale: upwardScale) })
    DashboardEntryList(count: points.count, besideChart: true) { index in
      let row = points[index]
      NessieDataRow(
        name(row, index),
        cells: [across, upward].map { key in
          NessieDataCell(dataset.column(key)?.label ?? key, dashboardCellText(row[key], definition.format))
        })
    }
  }

  private func name(_ row: [String: ChatValue], _ index: Int) -> String {
    label.flatMap { row[$0].flatMap(dashboardPlain) } ?? "#\(index + 1)"
  }
}

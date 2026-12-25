import NessieUI
import SwiftUI

// Number card, status and table: the widgets that are words rather than marks.

struct DashboardStatKeys {
  let value: String
  let compareTo: String?
  let higherIsBetter: Bool
  let spark: String?
}

struct DashboardStatBody: View {
  let definition: DashboardDefinition
  let dataset: DashboardDataset
  let keys: DashboardStatKeys

  private func change(from previous: Double?, to value: Double?) -> Double? {
    guard let value, let previous, previous != 0 else { return nil }
    return (value - previous) / abs(previous)
  }

  var body: some View {
    let row = dataset.rows.last
    let value = row?[keys.value]?.dashboardNumber
    let previous = keys.compareTo.flatMap { row?[$0]?.dashboardNumber }
    let delta = change(from: previous, to: value)
    let tone: NessieTone = delta.map { (keys.higherIsBetter ? $0 >= 0 : $0 <= 0) ? .success : .danger } ?? .neutral
    let change = delta.map { amount in
      let words = ["change": dashboardNumberText(abs(amount), DashboardNumberFormat(kind: "percent", precision: 1))]
      return amount >= 0 ? dashboardsText("change_up", words) : dashboardsText("change_down", words)
    }
    let caption = [change, definition.presentation.detail].compactMap { $0 }.joined(separator: " · ")
    NessieStatTile(
      dataset.column(keys.value)?.label ?? keys.value,
      value: value.map { dashboardNumberText($0, definition.format) } ?? "—",
      caption: caption.isEmpty ? nil : caption, tone: tone)
    trend
  }

  @ViewBuilder private var trend: some View {
    let values = keys.spark.map { key in dataset.rows.compactMap { $0[key]?.dashboardNumber } } ?? []
    if values.count > 1, let first = values.first, let last = values.last {
      // The ends are written out, so the shape reads without a list.
      let ends = [first, last].map { dashboardNumberText($0, definition.format) }
      NessieSparkline(
        dashboardsText("stat_trend") + ": " + ends.joined(separator: " → "),
        values: values, tone: dashboardMarkTone(definition.presentation.tone))
      HStack {
        Text(ends[0]).nessieText(.caption, .inkMuted)
        Spacer()
        Text(ends[1]).nessieText(.caption, .inkMuted)
      }
    }
  }
}

struct DashboardStatusBody: View {
  let dataset: DashboardDataset
  let state: String
  let since: String?
  let stateMap: [String: String]

  var body: some View {
    let row = dataset.rows.last
    // The author's declared vocabulary: a lookup, never a guess at what a value means.
    let mapped = row?[state].flatMap(dashboardPlain).flatMap { stateMap[$0] } ?? "unknown"
    switch mapped {
    case "ok": NessiePill(dashboardsText("status_ok"), tone: .success)
    case "warning": NessiePill(dashboardsText("status_warning"), tone: .warning)
    case "failing": NessiePill(dashboardsText("status_failing"), tone: .danger)
    default: NessiePill(dashboardsText("status_unknown"))
    }
    if let since, let value = row?[since], dashboardPlain(value) != nil {
      Text(dashboardsText("since") + " " + dashboardCellText(value, type: "datetime"))
        .nessieText(.caption, .inkMuted)
    }
  }
}

/// How many rows a card shows before the rest are asked for.
let dashboardRowPreview = 8

struct DashboardTableBody: View {
  let rows: [[String: ChatValue]]
  let columns: [DashboardTableColumn]
  let dataset: DashboardDataset
  let maxRows: Int

  @State private var expanded = false
  @Environment(\.openURL) private var openURL

  var body: some View {
    let bound = Array(rows.prefix(maxRows))
    let visible = expanded ? bound : Array(bound.prefix(dashboardRowPreview))
    ForEach(Array(visible.enumerated()), id: \.offset) { _, row in
      record(row)
    }
    if bound.count > visible.count {
      NessieLink(dashboardsText("moreRows", ["count": String(bound.count - visible.count)])) { expanded = true }
    } else if rows.count > bound.count {
      Text(dashboardsText("moreRows", ["count": String(rows.count - bound.count)]))
        .nessieText(.caption, .inkMuted)
    }
  }

  private func text(_ row: [String: ChatValue], _ column: DashboardTableColumn) -> String {
    dashboardCellText(row[column.key], column.format, type: dataset.column(column.key)?.type ?? "")
  }

  @ViewBuilder private func record(_ row: [String: ChatValue]) -> some View {
    if let head = columns.first {
      let badge = columns.dropFirst().first { $0.display == "badge" && dashboardPlain(row[$0.key] ?? .null) != nil }
      let tone = badge.flatMap { column in
        row[column.key].flatMap(dashboardPlain).flatMap { column.tones[$0] }.flatMap(NessieTone.init(rawValue:))
      }
      // The first column is the title; where it is also a bar, the bar needs a cell of its own.
      let facts = (head.display == "bar" ? [head] : []) + columns.dropFirst().filter { $0.key != badge?.key }
      NessieDataRow(
        text(row, head), status: badge.map { text(row, $0) }, statusTone: tone ?? .neutral,
        cells: facts.map { NessieDataCell($0.label, text(row, $0), share: share(row, $0)) })
      ForEach(columns.filter { $0.linkTo != nil }) { column in
        if let url = dashboardLink(column.linkTo.flatMap { row[$0] }) {
          NessieLink(text(row, column), icon: .link) { openURL(url) }
        }
      }
    }
  }

  /// A bar is scaled to its column across every row, so asking for more never changes a length.
  private func share(_ row: [String: ChatValue], _ column: DashboardTableColumn) -> Double? {
    guard column.display == "bar", let value = row[column.key]?.dashboardNumber else { return nil }
    let largest = rows.compactMap { $0[column.key]?.dashboardNumber }.max() ?? 0
    return largest > 0 ? max(0, min(value / largest, 1)) : 0
  }
}

import NessieUI
import SwiftUI

// What the bar's sheets hold while they are open (`SortEditor`, `ColumnsEditor`,
// `SummariseEditor` and `SaveViewForm` on the web). A draft is a copy of what it
// changes; the sheet's Apply puts it back.

/// The word that finishes a sheet that changes the bar's parts.
var tablesApply: String { tablesText("query.code.apply") }

/// Up to three sorts, each a column and its direction.
@MainActor
final class TableSortDraft: ObservableObject {
  @Published var order: [TableOrder] = []

  /// Adds a sort on the first column no sort names yet.
  func add(_ options: [TableSortOption]) {
    guard order.count < TableQueryLimit.sorts, let next = options.first(where: { option in
      !order.contains { $0.field == option.key }
    }) else { return }
    order.append(TableOrder(field: next.key, direction: "asc"))
  }
}

/// The columns hidden from the list; the last one shown stays.
@MainActor
final class TableColumnsDraft: ObservableObject {
  @Published var hidden: [String] = []

  func toggle(_ key: String, shown: Int) {
    if hidden.contains(key) {
      hidden.removeAll { $0 == key }
    } else if shown > 1 {
      hidden.append(key)
    }
  }
}

/// A column to group rows by, and by what grain when it is a date.
struct TableGroupPick: Identifiable {
  var field: String
  var grain: String?
  var id: String { field }
}

/// Summarise: group by one to three columns and show a measure for each group.
@MainActor
final class TableSummariseDraft: ObservableObject {
  /// False while the summary on show cannot be drawn; the sheet then offers the rows.
  @Published var drawable = true
  @Published var groups: [TableGroupPick] = []
  @Published var measures: [TableMeasure] = [TableMeasure(operation: .count, field: nil)]

  /// Starts from the summary on show, or from Number of rows when there is none.
  func load(_ summary: TableSummaryParts?) {
    guard let held = tableMeasures(of: summary) else {
      drawable = false
      groups = []
      return
    }
    drawable = true
    groups = held.groups.map { TableGroupPick(field: $0.field, grain: $0.grain) }
    measures = held.measures.isEmpty ? [TableMeasure(operation: .count, field: nil)] : held.measures
  }

  /// The summary the draft is. A summary that cannot be drawn shows the rows instead.
  func summary(choices: [TableQueryField]) -> TableSummaryParts? {
    guard drawable else { return nil }
    return tableSummaryParts(groups: groups.map { ($0.field, $0.grain) }, measures: measures)
  }

  /// The parts with this summary in place of the old one. A sort still names something when it
  /// names a group, a measure, or, for the rows, a column; the others go.
  func applied(
    to parts: TableQueryParts, choices: [TableQueryField], fields: [String: TableQueryField], liveKeys: [String]
  ) -> TableQueryParts {
    var next = parts
    let held = summary(choices: choices)
    let available = held.map { summary in
      tablesNamedGroups(summary, fields).map { $0.group.id } + summary.metrics.map { $0.id }
    }
    next.summary = held
    next.order = tableKeptOrder(parts.order, available: available ?? liveKeys)
    return next
  }
}

/// Name this view, for example To research. It keeps this filter for you and your team.
@MainActor
final class TableSaveViewDraft: ObservableObject {
  @Published var name = ""
  @Published var problem: String?
  @Published var saving = false

  var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  func prepare(named current: String?) {
    name = current ?? ""
    problem = nil
  }

  /// Saves what the bar shows, without its search: a search is a lookup, not something to keep.
  /// Answers the view when it was saved.
  func save(_ model: TablePageModel, client: TablesClient, tableID: String) async -> TableView? {
    guard let detail = model.detail else { return nil }
    problem = trimmed.isEmpty ? tablesText("query.saveView.needsName") : nil
    guard problem == nil, !saving else { return nil }
    saving = true
    defer { saving = false }
    var kept = model.parts
    kept.search = ""
    let liveKeys = detail.liveColumns.map(\.key)
    let document = tableQueryDocument(tableKey: detail.table.key, parts: kept, liveKeys: liveKeys)
    let layout = TableViewLayout(hiddenColumns: model.parts.hidden, widths: [:], footer: [:])
    do {
      return try await client.saveView(tableID, name: trimmed, query: document, layout: layout)
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
      return nil
    }
  }
}

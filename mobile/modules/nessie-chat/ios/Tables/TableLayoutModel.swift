import NessieUI
import SwiftUI

/// How a table's rows are laid out and what is worked out under them: the columns' widths and the
/// footer's totals (`useGridLayout.ts` and `footer-query.ts` on the web). A saved view keeps both with
/// its layout, for everyone who opens it; All rows keeps them per person, on this device.
@MainActor
final class TableLayoutModel: ObservableObject {
  /// All rows' own layout.
  @Published private var stored = TableViewLayout.plain
  /// A saved view's layout as it was just changed here, until the server has answered.
  @Published private var waiting: (view: String, layout: TableViewLayout)?
  /// The totals the server worked out, by column.
  @Published private(set) var values: [String: TableCellValue] = [:]
  /// The last read of the totals failed.
  @Published private(set) var unread = false

  private var keeping = 0
  private var widthsKey = ""
  private var footerKey = ""

  /// The most totals one query answers (`TABLE_QUERY_LIMITS.maxMetrics`).
  private static let maxTotals = 16

  /// One total: the column it stands under, and what is worked out.
  struct Total: Equatable {
    let field: TableQueryField
    let summary: String
  }

  // MARK: Where it is kept

  /// Reads what this person kept for All rows.
  func prepare(_ client: TablesClient, tableID: String) {
    let user = client.api.userID
    footerKey = PersonStore.key(
      "tables.footer." + tableID, user: user, earlier: "nessie.tables.grid-layout." + tableID)
    widthsKey = PersonStore.key("tables.widths." + tableID, user: user)
    let defaults = UserDefaults.standard
    stored = TableViewLayout(
      hiddenColumns: [], widths: defaults.dictionary(forKey: widthsKey) as? [String: Double] ?? [:],
      footer: defaults.dictionary(forKey: footerKey) as? [String: String] ?? [:])
  }

  /// The layout on show: the open view's, or this person's own for All rows.
  func layout(_ page: TablePageModel) -> TableViewLayout {
    guard let view = page.selectedView else { return stored }
    if let waiting, waiting.view == view.id { return waiting.layout }
    return view.layout
  }

  func width(_ column: TableColumn, _ page: TablePageModel) -> Double {
    TableGridShape.width(layout(page).widths[column.key], column.type, name: column.name)
  }

  /// Keeps a column's width. Answers the sentence for a refusal.
  func resize(
    _ column: String, to width: Double, page: TablePageModel, client: TablesClient, tableID: String
  ) async -> String? {
    var widths = layout(page).widths
    widths[column] = width
    return await keep(widths: widths, footer: layout(page).footer, page: page, client: client, tableID: tableID)
  }

  /// Keeps what is worked out under a column. Answers the sentence for a refusal.
  func choose(
    _ column: String, _ summary: String, page: TablePageModel, client: TablesClient, tableID: String
  ) async -> String? {
    var footer = layout(page).footer
    footer[column] = summary == "none" ? nil : summary
    return await keep(widths: layout(page).widths, footer: footer, page: page, client: client, tableID: tableID)
  }

  private func keep(
    widths: [String: Double], footer: [String: String], page: TablePageModel, client: TablesClient, tableID: String
  ) async -> String? {
    guard let view = page.selectedView else {
      stored = TableViewLayout(hiddenColumns: [], widths: widths, footer: footer)
      UserDefaults.standard.set(widths, forKey: widthsKey)
      UserDefaults.standard.set(footer, forKey: footerKey)
      return nil
    }
    let next = TableViewLayout(hiddenColumns: view.layout.hiddenColumns, widths: widths, footer: footer)
    waiting = (view.id, next)
    keeping += 1
    let current = keeping
    defer { if current == keeping { waiting = nil } }
    let layout: [String: Any] = ["hiddenColumns": next.hiddenColumns, "widths": widths, "footer": footer]
    do {
      let saved = try await client.updateView(tableID, view.id, ["layout": layout])
      page.keptLayout(saved)
      if current == keeping { await page.load(client, tableID: tableID, view: page.viewID) }
      return nil
    } catch {
      return tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  // MARK: The totals

  /// The columns on show, as a query names them.
  func columns(_ page: TablePageModel) -> [TableQueryField] {
    page.shownColumns.compactMap { page.fields[$0.key] }
  }

  func totals(_ page: TablePageModel) -> [Total] {
    let footer = layout(page).footer
    return columns(page).compactMap { field in
      guard let summary = footer[field.key], summary != "none", Self.choices(field.type).contains(summary)
      else { return nil }
      return Total(field: field, summary: summary)
    }.prefix(Self.maxTotals).map { $0 }
  }

  /// The counts for every column, the figures for numbers, the ends for dates.
  static func choices(_ type: TableColumnType) -> [String] {
    let counts = ["none", "filled", "empty", "unique"]
    if type.isNumber { return counts + ["sum", "avg", "min", "max"] }
    return type.isTime ? counts + ["min", "max"] : counts
  }

  /// Dates say Earliest and Latest where numbers say Lowest and Highest.
  static func choiceName(_ type: TableColumnType, _ summary: String) -> String {
    var word = summary
    if type.isTime {
      if summary == "min" { word = "earliest" }
      if summary == "max" { word = "latest" }
    }
    return tablesText("footer.choices." + word)
  }

  private static func metric(_ total: Total, id: String) -> TableMetric {
    let field = total.field.key
    switch total.summary {
    case "filled", "empty":
      let comparison: TableComparison = total.summary == "filled" ? .isNotNull : .isNull
      return TableMetric(
        id: id, operation: "count", field: nil,
        filter: .field(TableFieldPredicate(field: field, comparison: comparison)))
    case "unique": return TableMetric(id: id, operation: "countDistinct", field: field, filter: nil)
    default: return TableMetric(id: id, operation: total.summary, field: field, filter: nil)
    }
  }

  func text(_ total: Total) -> String {
    if unread { return "–" }
    guard let value = values[total.field.key], value != .null else { return "" }
    if ["filled", "empty", "unique"].contains(total.summary) {
      return tableFigure(of: value).map { tableCount(Int($0)) } ?? tableCellText(value)
    }
    let style = total.field.style
    if total.summary == "avg", let figure = tableFigure(of: value) {
      let places = style.type == .decimal ? style.scale ?? 2 : 2
      return tableWithUnit(TableFormats.shared.figure(figure, locale: chatLocale(), scale: places), style.unit)
    }
    return tableCell(style, value)
  }

  /// What makes the totals read again.
  struct ReadKey: Equatable {
    let totals: [Total]
    let filter: TablePredicate?
    let search: String
    let rows: [TableRow]
  }

  func readKey(_ page: TablePageModel) -> ReadKey {
    ReadKey(
      totals: totals(page), filter: page.parts.filter, search: page.parts.trimmedSearch, rows: page.rows)
  }

  /// One aggregate the server runs over the same filter and search as the rows.
  func read(_ page: TablePageModel, client: TablesClient, tableID: String) async {
    let asked = totals(page)
    guard !asked.isEmpty, let key = page.detail?.table.key else {
      values = [:]
      return
    }
    let metrics = asked.enumerated().map { Self.metric($0.element, id: "f" + String($0.offset)) }
    let search = page.parts.trimmedSearch
    let query = TableQueryDocument.aggregate(TableAggregateQuery(
      from: key, filter: page.parts.filter, search: search.isEmpty ? nil : search, dimensions: [],
      metrics: metrics, having: nil, order: [], take: 1))
    do {
      let answer = try await client.query(tableID, query)
      guard !Task.isCancelled, client.api.isActive else { return }
      var next: [String: TableCellValue] = [:]
      if case .aggregate(let groups, _, _, _) = answer, let group = groups.first {
        for (index, total) in asked.enumerated() { next[total.field.key] = group["f" + String(index)] }
      }
      values = next
      unread = false
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      unread = true
    }
  }
}

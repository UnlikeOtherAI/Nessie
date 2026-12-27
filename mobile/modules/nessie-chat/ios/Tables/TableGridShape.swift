import Foundation

// The shape of a table's grid: how wide a column is, what order the columns stand in, and which rows
// it shows (`column-types.ts`, `column-order.ts` and `useGridRows.ts` on the web).
// The same rules live in tables/TableGridShape.kt.

enum TableGridShape {
  /// How narrow and how wide a column can be dragged.
  static let widths: ClosedRange<Double> = 60...2_000
  /// How many rows before the end the next page is read.
  static let ahead = 40

  /// The new one-based start of an intact selection, or nil if it lost or gained any cells.
  static func spanStart<Item>(
    _ first: Int, _ last: Int, from before: [Item], to after: [Item], id: KeyPath<Item, String>
  ) -> Int? {
    guard first > 0, last >= first, last <= before.count else { return nil }
    let start = first - 1
    let target = before[start][keyPath: id]
    let same = after.indices.contains(start) && after[start][keyPath: id] == target
    guard let next = same ? start : after.firstIndex(where: { $0[keyPath: id] == target }),
      next + last - first < after.count else { return nil }
    for offset in 0...(last - first) {
      if after[next + offset][keyPath: id] != before[start + offset][keyPath: id] { return nil }
    }
    return next + 1
  }

  /// A column's width before anybody drags it: its type's, or wide enough to read its whole name.
  static func firstWidth(_ type: TableColumnType, name: String) -> Double {
    let standard: Double
    switch type {
    case .text: standard = 200
    case .multiline: standard = 260
    case .decimal: standard = 130
    case .integer: standard = 120
    case .boolean: standard = 96
    case .date: standard = 140
    case .instant: standard = 190
    case .choice, .phone: standard = 160
    case .email, .url: standard = 220
    }
    return max(standard, min(320, Double(name.utf16.count) * 8 + 76))
  }

  /// The width a column is drawn at: the one kept for it, within what a column may be.
  static func width(_ kept: Double?, _ type: TableColumnType, name: String) -> Double {
    kept.map { min(max($0, widths.lowerBound), widths.upperBound) } ?? firstWidth(type, name: name)
  }

  /// The order of the columns with one of them moved to where another stands. Hidden columns keep
  /// their places, so moving past a neighbour on the screen may pass several in the table.
  static func moved(_ order: [String], _ column: String, onto target: String) -> [String] {
    guard let from = order.firstIndex(of: column), let place = order.firstIndex(of: target), from != place
    else { return order }
    var next = order.filter { $0 != column }
    guard let index = next.firstIndex(of: target) else { return order }
    next.insert(column, at: from < place ? index + 1 : index)
    return next
  }

  /// The order with a column just made put beside the one it was inserted from.
  static func inserted(_ order: [String], _ made: String, beside column: String, after: Bool) -> [String] {
    var next = order.filter { $0 != made }
    let index = next.firstIndex(of: column).map { after ? $0 + 1 : $0 } ?? next.count
    next.insert(made, at: index)
    return next
  }

  /// The rows read, then the ones added here that no read has brought yet.
  static func rows(_ read: [TableRow], added: [TableRow]) -> [TableRow] {
    guard !added.isEmpty else { return read }
    let known = Set(read.map(\.id))
    return read + added.filter { !known.contains($0.id) }
  }

  /// Where a link or an email address leads; a bare domain gets a scheme. Any scheme but the web's
  /// own leads nowhere: a cell is written by whoever may edit the table.
  static func address(_ type: TableColumnType, _ value: TableCellValue) -> URL? {
    guard let text = value.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
    if type == .email { return URL(string: "mailto:" + text) }
    guard type == .url else { return nil }
    let lower = text.lowercased()
    if lower.hasPrefix("https://") || lower.hasPrefix("http://") { return URL(string: text) }
    let hasScheme = text.range(of: "^[a-z][a-z0-9+.-]*:", options: [.regularExpression, .caseInsensitive]) != nil
    return hasScheme ? nil : URL(string: "https://" + text)
  }
}

/// "Filter by this column": a condition on the column, added to the filter, for the Filter sheet to finish.
func tableFilterWithColumn(_ filter: TablePredicate?, _ key: String) -> TablePredicate {
  let condition = TablePredicate.field(TableFieldPredicate(field: key, comparison: .isNotNull))
  guard let filter else { return condition }
  if case .all(let items) = filter { return .all(items + [condition]) }
  return .all([filter, condition])
}

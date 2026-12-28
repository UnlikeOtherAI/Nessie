import Foundation

/// Export keeps the search as typed and the columns and order at the time the sheet opened.
struct TableExportView {
  let tableKey: String
  let parts: TableQueryParts
  let query: TableQueryDocument

  init(tableKey: String, parts: TableQueryParts, search: String, liveKeys: [String]) {
    self.tableKey = tableKey
    var requested = parts
    requested.search = search
    self.parts = requested
    query = tableQueryDocument(tableKey: tableKey, parts: requested, liveKeys: liveKeys)
  }
}

/// The rows a selection or an answer names, for Export to send (`TableExportRowsTarget` on the web).
enum TableExportTarget: Equatable {
  /// Ticked rows, by id.
  case ids([String])
  /// Every row the bar's filter and search match.
  case matching(filter: TablePredicate?, search: String, count: Int)
  /// The rows an answer counted.
  case query(TableQueryDocument, count: Int?)

  /// How many rows it names, when that is known.
  var count: Int? {
    switch self {
    case .ids(let ids): return ids.count
    case .matching(_, _, let count): return count
    case .query(_, let count): return count
    }
  }

  /// Preserve every ticked ID, the visible columns and their sort order.
  func document(tableKey: String, showing: TableQueryDocument) -> TableQueryDocument? {
    var select: [String]?
    var order: [TableOrder] = []
    if case .records(let query) = showing {
      select = query.select
      order = query.order
    }
    func records(_ filter: TablePredicate?, _ search: String?, selected: Bool) -> TableQueryDocument {
      .records(TableRecordsQuery(
        from: tableKey, select: selected ? select : nil, filter: filter, search: search,
        order: selected ? order : [], take: TableQueryLimit.pageRows, cursor: nil))
    }
    switch self {
    case .ids(let ids):
      guard let filter = tableRowIdSets(ids) else { return nil }
      let document = records(filter, nil, selected: true)
      guard let data = try? JSONSerialization.data(withJSONObject: document.wire, options: .withoutEscapingSlashes),
        data.count <= TableQueryLimit.documentBytes else { return nil }
      return document
    case .matching(let filter, let search, _):
      return records(filter, search.isEmpty ? nil : search, selected: true)
    case .query(let query, _):
      if case .records = query { return query }
      return records(query.filter, query.search, selected: false)
    }
  }
}

/// Nest just enough OR groups to fit the root. Never export a prefix of the selection.
func tableRowIdSets(_ ids: [String]) -> TablePredicate? {
  let size = TableQueryLimit.inValues
  let width = TableQueryLimit.booleanItems
  guard !ids.isEmpty, ids.count <= TableQueryLimit.predicateNodes * size else { return nil }
  let leaves: [TablePredicate] = stride(from: 0, to: ids.count, by: size).map { start in
    let values = ids[start..<min(start + size, ids.count)].map { TableCellValue.string($0) }
    return .field(TableFieldPredicate(field: "id", comparison: .anyOf, values: values))
  }
  if leaves.count == 1 { return leaves.first }
  var groups: [TablePredicate] = []
  var rest = leaves[...]
  while groups.count + rest.count > width {
    groups.append(.any(Array(rest.prefix(width))))
    rest = rest.dropFirst(width)
  }
  guard leaves.count + groups.count + 1 <= TableQueryLimit.predicateNodes else { return nil }
  return .any(groups + Array(rest))
}

/// The rows picked on the page: some by id, or every row the bar's filter and search match.
enum TableRowSelection: Equatable {
  case ids(Set<String>)
  case all

  var isAll: Bool { self == .all }

  func contains(_ id: String) -> Bool {
    if case .ids(let ids) = self { return ids.contains(id) }
    return true
  }

  /// Unticking one of "all" leaves the rows read so far, less that one (`toggleRow`).
  mutating func toggle(_ id: String, loaded: [String]) {
    var ids: Set<String>
    if case .ids(let held) = self { ids = held } else { ids = Set(loaded) }
    if ids.contains(id) { ids.remove(id) } else { ids.insert(id) }
    self = .ids(ids)
  }

  func count(matching: Int) -> Int {
    if case .ids(let ids) = self { return ids.count }
    return matching
  }
}

/// A count alone cannot distinguish two searches or two sets of ticked rows.
/// A nil selection means the menu action for every row matching a filter.
struct TableRowDeletion: Equatable {
  let viewID: String?
  let parts: TableQueryParts
  let selection: TableRowSelection?
  let count: Int

  init?(
    viewID: String?, parts: TableQueryParts, shown: TableQueryParts?, search: String,
    selection: TableRowSelection?, total: Int?
  ) {
    guard parts == shown, search == parts.search, parts.summary == nil,
      selection != nil || parts.isNarrowed, let total, total > 0
    else { return nil }
    self.viewID = viewID
    self.parts = parts
    self.selection = selection
    count = selection?.count(matching: total) ?? total
    if count == 0 { return nil }
  }
}

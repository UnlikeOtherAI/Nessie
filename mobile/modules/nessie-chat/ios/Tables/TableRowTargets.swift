/// Export keeps the search as typed and the columns and order at the time the sheet opened.
struct TableExportView {
  let parts: TableQueryParts
  let query: TableQueryDocument

  init(tableKey: String, parts: TableQueryParts, search: String, liveKeys: [String]) {
    var requested = parts
    requested.search = search
    self.parts = requested
    query = tableQueryDocument(tableKey: tableKey, parts: requested, liveKeys: liveKeys)
  }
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

import Foundation

// One history entry as a sentence (`history-sentence.ts` on the web): who did what, naming the row
// by its first column. Each sentence is one whole translated phrase in `transfer.history.change.*`.

/// What a sentence needs to name things: columns by id (removed ones too) and rows by their first column.
struct TableHistoryNames {
  let column: (String) -> TableColumn?
  let rowName: (String) -> String?
  /// A changed cell's value as it reads, "blank" when there is none.
  let cellText: (TableColumn?, TableCellValue) -> String
  let actor: String
  let aRow: String
  let aColumn: String
}

/// What a Restore on the entry puts back.
enum TableHistoryRestore: Equatable {
  case rows([String])
  case column(String)
}

struct TableHistorySentence {
  /// The key under `transfer.history.change.`.
  let key: String
  var values: [String: String]
  /// Set where the phrase takes a plural.
  var count: Int?
  /// The row the sentence names.
  var rowID: String?
  /// The rows "Show these rows" filters the table to, with the search the change carried.
  var showRows: (filter: TablePredicate, search: String)?
  var restore: TableHistoryRestore?

  init(_ key: String, _ values: [String: String], count: Int? = nil) {
    self.key = key
    self.values = values
    self.count = count
  }
}

func tableHistorySentence(_ entry: TableHistoryEntry, names: TableHistoryNames) -> TableHistorySentence {
  if entry.kind.isTable { return tableSentence(entry, names) }
  if entry.kind.isColumn { return columnSentence(entry, names) }
  return rowsSentence(entry, names)
}

/// The rows on a page of history that a sentence names by their first column: at most 100.
func tableHistoryNamedRows(_ entries: [TableHistoryEntry]) -> [String] {
  var ids: [String] = []
  for entry in entries where entry.rowCount == 1 {
    var found: String?
    if entry.kind == .rowsUpdate {
      let rows = Set((entry.detail.cells ?? []).map(\.rowId))
      if rows.count == 1 { found = rows.first }
    }
    if entry.kind == .rowsInsert { found = entry.detail.rowIds?.first }
    if let found, !ids.contains(found) { ids.append(found) }
  }
  return Array(ids.prefix(100))
}

private func renamed(_ entry: TableHistoryEntry) -> (before: String, after: String)? {
  guard entry.detail.fields?.count == 1, let change = entry.detail.fields?["name"] else { return nil }
  return (change.before.text, change.after.text)
}

private func tableSentence(_ entry: TableHistoryEntry, _ names: TableHistoryNames) -> TableHistorySentence {
  let actor = ["actor": names.actor]
  switch entry.kind {
  case .tableCreate: return TableHistorySentence("tableCreate", actor)
  case .tableDelete: return TableHistorySentence("tableDelete", actor)
  case .tableRestore: return TableHistorySentence("tableRestore", actor)
  default:
    if let change = renamed(entry), !change.after.isEmpty {
      return TableHistorySentence("tableRename", ["actor": names.actor, "name": change.after])
    }
    return TableHistorySentence("tableUpdate", actor)
  }
}

/// A column whose name is gone takes the sentence of its own, "removed a column".
private func columnSentence(_ entry: TableHistoryEntry, _ names: TableHistoryNames) -> TableHistorySentence {
  let named = entry.detail.columnId.flatMap { names.column($0)?.name }
  func about(_ key: String) -> TableHistorySentence {
    guard let named else { return TableHistorySentence(key + "Unnamed", ["actor": names.actor]) }
    return TableHistorySentence(key, ["actor": names.actor, "column": named])
  }
  switch entry.kind {
  case .columnAdd: return about("columnAdd")
  case .columnRestore: return about("columnRestore")
  case .columnRemove:
    var sentence = about("columnRemove")
    if entry.restorable, let id = entry.detail.columnId { sentence.restore = .column(id) }
    return sentence
  default:
    if entry.detail.columnId == nil && entry.detail.fields?["order"] != nil {
      return TableHistorySentence("columnOrder", ["actor": names.actor])
    }
    if let change = renamed(entry), !change.before.isEmpty, !change.after.isEmpty {
      return TableHistorySentence(
        "columnRename", ["actor": names.actor, "before": change.before, "after": change.after])
    }
    return about("columnUpdate")
  }
}

/// The rows an entry names: by id when it kept them, else its filter and search.
private func rowsOf(_ entry: TableHistoryEntry) -> (filter: TablePredicate, search: String)? {
  if let ids = entry.detail.rowIds, !ids.isEmpty { return (tableRowIdsPredicate(ids), "") }
  if let filter = entry.detail.filter { return (filter, entry.detail.search ?? "") }
  return nil
}

/// One cell of one row, one row, one column in many rows, or many rows.
private func updateSentence(_ entry: TableHistoryEntry, _ names: TableHistoryNames) -> TableHistorySentence {
  let cells = entry.detail.cells ?? []
  let rows = Set(cells.map(\.rowId))
  let columns = Set(cells.map(\.columnId))
  let columnName: (String) -> String = { names.column($0)?.name ?? names.aColumn }
  if entry.rowCount == 1, rows.count == 1, let row = rows.first {
    var values = ["actor": names.actor, "row": names.rowName(row) ?? names.aRow]
    var key = "rowChange"
    if cells.count == 1, let cell = cells.first {
      let column = names.column(cell.columnId)
      values["column"] = columnName(cell.columnId)
      values["before"] = names.cellText(column, cell.before)
      values["after"] = names.cellText(column, cell.after)
      key = "cellChange"
    }
    var sentence = TableHistorySentence(key, values)
    sentence.rowID = row
    return sentence
  }
  var sentence: TableHistorySentence
  if columns.count == 1, let column = columns.first {
    sentence = TableHistorySentence(
      "columnInRows", ["actor": names.actor, "column": columnName(column)], count: entry.rowCount)
  } else {
    sentence = TableHistorySentence("rowsChange", ["actor": names.actor], count: entry.rowCount)
  }
  sentence.showRows = rowsOf(entry)
  return sentence
}

private func rowsSentence(_ entry: TableHistoryEntry, _ names: TableHistoryNames) -> TableHistorySentence {
  let actor = ["actor": names.actor]
  let count = entry.rowCount
  switch entry.kind {
  case .rowsUpdate: return updateSentence(entry, names)
  case .rowsInsert:
    if count == 1, let row = entry.detail.rowIds?.first {
      var sentence = TableHistorySentence(
        "rowAdd", ["actor": names.actor, "row": names.rowName(row) ?? names.aRow])
      sentence.rowID = row
      return sentence
    }
    var sentence = TableHistorySentence("rowsInsert", actor, count: count)
    sentence.showRows = rowsOf(entry)
    return sentence
  case .rowsRestore:
    var sentence = TableHistorySentence("rowsRestore", actor, count: count)
    sentence.showRows = rowsOf(entry)
    return sentence
  case .importRows: return TableHistorySentence("import", actor, count: count)
  default:
    var sentence = TableHistorySentence("rowsDelete", actor, count: count)
    if entry.restorable, let ids = entry.detail.rowIds, !ids.isEmpty { sentence.restore = .rows(ids) }
    return sentence
  }
}

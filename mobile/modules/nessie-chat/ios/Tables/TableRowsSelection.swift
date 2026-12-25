import NessieUI
import SwiftUI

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

  /// The rows as a query on the table, keeping the columns that show (`targetQuery`).
  func document(tableKey: String, showing: TableQueryDocument?) -> TableQueryDocument {
    var select: [String]?
    if case .records(let query) = showing { select = query.select }
    func records(_ filter: TablePredicate?, _ search: String?, _ select: [String]?) -> TableQueryDocument {
      .records(TableRecordsQuery(
        from: tableKey, select: select, filter: filter, search: search, order: [],
        take: TableQueryLimit.pageRows, cursor: nil))
    }
    switch self {
    case .ids(let ids): return records(tableRowIdSets(ids), nil, select)
    case .matching(let filter, let search, _): return records(filter, search.isEmpty ? nil : search, select)
    case .query(let query, _):
      // A counted answer exports the rows it counted, not the one-line count.
      if case .records = query { return query }
      return records(query.filter, query.search, nil)
    }
  }
}

/// Ticked rows as a filter: sets of 100, joined by "any of", as many as a group holds (`rowIdsWhere`).
func tableRowIdSets(_ ids: [String]) -> TablePredicate {
  let size = 100
  let sets = stride(from: 0, to: ids.count, by: size).prefix(16).map { start -> TablePredicate in
    let values = ids[start..<min(start + size, ids.count)].map { TableCellValue.string($0) }
    return .field(TableFieldPredicate(field: "id", comparison: .anyOf, values: values))
  }
  if sets.count == 1, let only = sets.first { return only }
  return .any(sets)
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

/// "3 rows selected" · Delete 3 rows · Export selected · Clear.
struct TableSelectionBar: View {
  let count: Int
  let canDelete: Bool
  let delete: () -> Void
  let export: () -> Void
  let clear: () -> Void

  var body: some View {
    let values = ["formatted": tableCount(count)]
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(tablesCount("bulk.selected", count, values)).nessieText(.label, .ink)
      NessieButtonRow {
        if count >= 1 {
          if canDelete {
            NessieButton(tablesCount("bulk.delete", count, values), size: .compact, destructive: true, action: delete)
          }
          NessieButton(tablesText("bulk.export"), size: .compact, action: export)
        }
        NessieButton(tablesText("bulk.clear"), size: .compact, action: clear)
      }
    }
    .nessiePageMargin()
  }
}

extension TablePageModel {
  /// Deletes ticked rows by id, 500 to a call. Answers what went, and why any stayed.
  func deleteRows(
    _ client: TablesClient, tableID: String, ids: [String]
  ) async -> (deleted: [String], problem: String?) {
    let written = await write(client, tableID: tableID, mode: "delete", ids: ids)
    return (written.accepted, written.problem)
  }

  /// Puts deleted rows back, for Undo. Answers why any could not be.
  func restoreRows(_ client: TablesClient, tableID: String, ids: [String]) async -> String? {
    await write(client, tableID: tableID, mode: "restore", ids: ids).problem
  }

  private func write(
    _ client: TablesClient, tableID: String, mode: String, ids: [String]
  ) async -> (accepted: [String], problem: String?) {
    guard let key = detail?.table.key else { return ([], tablesText("save.noAnswer")) }
    let size = 500
    var accepted: [String] = []
    var problem: String?
    do {
      for start in stride(from: 0, to: ids.count, by: size) {
        let chunk = Array(ids[start..<min(start + size, ids.count)])
        let answer = try await client.write(tableID, ["table": key, "mode": mode, "ids": chunk])
        accepted += answer.outcomes.filter(\.isAccepted).compactMap(\.id)
        if let refused = answer.outcomes.first(where: { !$0.isAccepted }) {
          problem = tablesRefusalMessage(tablesOutcomeRefusal(refused))
        }
      }
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
    await load(client, tableID: tableID, view: viewID)
    await run(client, tableID: tableID)
    return (accepted, problem)
  }
}

extension TablePage {
  /// "Export these rows", offered while a filter, a search, a sort or a summary shapes what shows.
  @ViewBuilder var exportTheseRows: some View {
    if model.parts.isRefined || model.parts.isNarrowed {
      NessieButton(tablesText("transfer.export.theseRows"), icon: .share, size: .compact) { openExport() }
        .nessiePageMargin()
    }
  }

  /// How many rows are picked.
  var selectedCount: Int { selection?.count(matching: model.total ?? model.rows.count) ?? 0 }

  @ViewBuilder func selectionBar(_ detail: TableDetail) -> some View {
    if selection != nil && model.parts.summary == nil {
      TableSelectionBar(
        count: selectedCount, canDelete: detail.access.canEdit, delete: askDeleteSelected,
        export: exportSelected, clear: { selection = nil })
    }
  }

  /// Above 50 rows a delete asks first; every matching row has a limit of its own.
  private func askDeleteSelected() {
    let count = selectedCount
    if selection?.isAll == true && count > TableQueryLimit.filterWrite {
      toast = NessieToast(tablesText("bulk.cannotDeleteAll"))
    } else if count > 50 {
      deleting = count
      askingDelete = true
    } else {
      deleting = count
      Task { await deleteSelected() }
    }
  }

  private func exportSelected() {
    switch selection {
    case .ids(let ids): openExport(.ids(Array(ids)))
    case .all:
      openExport(.matching(filter: model.parts.filter, search: model.parts.trimmedSearch, count: selectedCount))
    case nil: break
    }
  }

  /// Ticked rows go by id and can be undone; every matching row goes in one write by filter.
  @MainActor func deleteSelected() async {
    guard let picked = selection else { return }
    selection = nil
    guard case .ids(let ids) = picked else {
      toast = NessieToast(await model.deleteMatching(client, tableID: tableID, expected: deleting))
      return
    }
    let outcome = await model.deleteRows(client, tableID: tableID, ids: Array(ids))
    let removed = outcome.deleted
    grid.forget(removed)
    guard !removed.isEmpty else {
      if let problem = outcome.problem { toast = NessieToast(problem) }
      return
    }
    let sentence = tablesCount("bulk.deleted", removed.count, ["formatted": tableCount(removed.count)])
    let message = outcome.problem.map { sentence + " " + $0 } ?? sentence
    toast = NessieToast(message, actionTitle: tablesText("bulk.undo")) {
      Task { @MainActor in
        if let problem = await model.restoreRows(client, tableID: tableID, ids: removed) {
          toast = NessieToast(problem)
        }
      }
    }
  }
}

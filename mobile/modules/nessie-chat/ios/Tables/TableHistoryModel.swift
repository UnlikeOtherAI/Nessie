import NessieUI
import SwiftUI

/// A table's change log, newest first, a page at a time, with what its sentences name.
@MainActor
final class TableHistoryModel: ObservableObject {
  @Published var entries: [TableHistoryEntry] = []
  @Published var loading = false
  @Published var problem: String?
  @Published var paging: NessiePagingState = .finished
  /// The entry whose Restore is being written.
  @Published var restoring: Int?
  /// "Restored.", or why a restore was refused.
  @Published var note: String?

  private var cursor: String?
  private var removed: [TableColumn] = []
  private var rowNames: [String: String] = [:]

  /// Reads the first page again, with the columns since removed and the rows it names.
  func load(_ client: TablesClient, detail: TableDetail) async {
    loading = entries.isEmpty
    problem = nil
    defer { loading = false }
    do {
      let page = try await client.history(detail.table.id, cursor: nil)
      let bin = try await client.bin()
      removed = bin.tables.first { $0.table.id == detail.table.id }?.removedColumns ?? []
      try await name(client, detail: detail, entries: page.entries)
      guard !Task.isCancelled, client.api.isActive else { return }
      entries = page.entries
      cursor = page.cursor
      paging = page.cursor == nil ? .finished : .more
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  func more(_ client: TablesClient, detail: TableDetail) async {
    guard let cursor, paging != .loading else { return }
    paging = .loading
    do {
      let page = try await client.history(detail.table.id, cursor: cursor)
      try await name(client, detail: detail, entries: page.entries)
      guard !Task.isCancelled, client.api.isActive else { return }
      entries += page.entries
      self.cursor = page.cursor
      paging = page.cursor == nil ? .finished : .more
    } catch {
      paging = .failed(tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }

  /// Reads the first column of each row a single-row change touched. A row since deleted has no name.
  private func name(_ client: TablesClient, detail: TableDetail, entries: [TableHistoryEntry]) async throws {
    let ids = tableHistoryNamedRows(entries)
    guard let first = detail.liveColumns.first, !ids.isEmpty else { return }
    let parts = TableQueryParts(
      filter: tableRowIdsPredicate(ids), order: [], hidden: detail.liveColumns.dropFirst().map(\.key),
      summary: nil, search: "")
    let document = tableQueryDocument(
      tableKey: detail.table.key, parts: parts, liveKeys: detail.liveColumns.map(\.key))
    guard case .records(let rows, _, _, _) = try await client.query(detail.table.id, document) else { return }
    for row in rows {
      let text = tableCell(first.style, row.values[first.key] ?? .null)
      if !text.isEmpty { rowNames[row.id] = text }
    }
  }

  func sentence(_ entry: TableHistoryEntry, detail: TableDetail) -> TableHistorySentence {
    let blank = tablesText("transfer.history.blank")
    return tableHistorySentence(entry, names: TableHistoryNames(
      column: { id in detail.columns.first { $0.id == id } ?? self.removed.first { $0.id == id } },
      rowName: { self.rowNames[$0] },
      cellText: { column, value in
        let text = column.map { tableCell($0.style, value) } ?? tableCellText(value)
        return text.isEmpty ? blank : text
      },
      actor: tablesActorName(entry.actor),
      aRow: tablesText("transfer.history.aRow"), aColumn: tablesText("transfer.history.aColumn")))
  }

  func rowExists(_ id: String) -> Bool { rowNames[id] != nil }

  /// Puts back a removed column, or deleted rows 500 at a time. True when something changed.
  func restore(
    _ client: TablesClient, detail: TableDetail, seq: Int, what: TableHistoryRestore
  ) async -> Bool {
    guard restoring == nil else { return false }
    restoring = seq
    note = nil
    defer { restoring = nil }
    do {
      var refusal: TableRefusalRead?
      switch what {
      case .column(let id):
        _ = try await client.restoreColumn(detail.table.id, id)
      case .rows(let ids):
        for start in stride(from: 0, to: ids.count, by: 500) {
          let chunk = Array(ids[start..<min(start + 500, ids.count)])
          let answer = try await client.write(
            detail.table.id, ["table": detail.table.key, "mode": "restore", "ids": chunk])
          if refusal == nil, let refused = answer.outcomes.first(where: { !$0.isAccepted }) {
            refusal = tablesOutcomeRefusal(refused)
          }
        }
      }
      note = refusal.map { tablesRefusalMessage($0) } ?? tablesText("transfer.history.restored")
      return true
    } catch {
      note = tablesRefusalMessage(tablesRefusalRead(of: error))
      return false
    }
  }
}

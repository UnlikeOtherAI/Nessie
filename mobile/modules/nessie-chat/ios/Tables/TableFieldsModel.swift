import NessieUI
import SwiftUI

/// What a refused column save left to say.
enum TableColumnHeld: Equatable {
  /// Values a type change would empty.
  case convert(count: Int, examples: [TableCellValue], rowIDs: [String])
  /// Can't be empty or No duplicates cannot go on yet.
  case onSwitch(sentence: String, rowIDs: [String])
  case other(String)
}

/// What a type change would empty.
struct TableColumnConversion {
  let count: Int
  let examples: [TableCellValue]
  let rowIDs: [String]
}

/// The fields sheet: the list of columns, or one column being added or edited.
@MainActor
final class TableFieldsModel: ObservableObject {
  enum Mode: Equatable {
    case list
    case add
    case edit(TableColumn)
  }

  @Published var mode: Mode = .list
  @Published var draft = TableColumnDraft()
  @Published var tried = false
  @Published var preview: TableTypeChangePreview?
  @Published var held: TableColumnHeld?
  @Published var busy = false
  /// Where a new column goes, when it was asked for beside another one.
  struct Beside {
    let column: String
    let after: Bool
    /// The columns there were before it.
    let known: [String]
  }

  private var beside: Beside?
  /// Opened on one column from its own name, not from the list of them: saving it is the end of it.
  private(set) var isDirect = false

  var editing: TableColumn? {
    if case .edit(let column) = mode { return column }
    return nil
  }

  func show(_ next: Mode, beside: Beside? = nil, isDirect: Bool = false) {
    mode = next
    self.isDirect = isDirect
    self.beside = beside
    draft = editing.map(TableColumnDraft.init(column:)) ?? TableColumnDraft()
    tried = false
    preview = nil
    held = nil
  }

  /// The kind a type change would store, on an existing column; nil when the stored kind stays.
  var changedKind: TableColumnKind? {
    guard let editing, draft.type.kind != editing.kind else { return nil }
    return draft.type.kind
  }

  /// What a type change would empty: the server's last answer, or what the preview found.
  var converting: TableColumnConversion? {
    if case .convert(let count, let examples, let rowIDs)? = held {
      return TableColumnConversion(count: count, examples: examples, rowIDs: rowIDs)
    }
    guard changedKind != nil, let preview, preview.unconvertible > 0 else { return nil }
    return TableColumnConversion(
      count: preview.unconvertible, examples: preview.examples, rowIDs: preview.rowIds)
  }

  /// Asks what the picked type would empty, as soon as it is picked.
  func readPreview(_ client: TablesClient, tableID: String, rowCount: Int) async {
    preview = nil
    guard let editing, let kind = changedKind, rowCount > 0 else { return }
    let options = draft.options
    do {
      let answer = try await client.typePreview(tableID, editing.id, kind: kind, options: options)
      guard !Task.isCancelled, client.api.isActive else { return }
      preview = answer
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      held = .other(tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }

  /// Saves the column. True when the server holds it.
  func save(_ client: TablesClient, tableID: String) async -> Bool {
    tried = true
    guard draft.problems.isEmpty, !busy else { return false }
    busy = true
    defer { busy = false }
    do {
      if let editing {
        let update = draft.update(of: editing, emptyUnconvertible: converting != nil)
        if !update.isEmpty { _ = try await client.updateColumn(tableID, editing.id, update) }
      } else {
        let made = try await client.addColumn(tableID, draft.definition)
        return await place(client, made)
      }
      return true
    } catch {
      refused(error)
      return false
    }
  }

  /// Puts a column just made beside the one it was inserted from. When only that is refused the sheet
  /// goes on with the column there now is, so the draft is not sent a second time.
  private func place(_ client: TablesClient, _ detail: TableDetail) async -> Bool {
    guard let beside, let made = detail.liveColumns.first(where: { !beside.known.contains($0.id) }) else { return true }
    self.beside = nil
    let order = detail.liveColumns.map(\.id)
    let next = TableGridShape.inserted(order, made.id, beside: beside.column, after: beside.after)
    guard next != order else { return true }
    do {
      _ = try await client.reorderColumns(detail.table.id, next)
      return true
    } catch {
      show(.edit(made))
      refused(error)
      return false
    }
  }

  private func refused(_ error: Error) {
    let refusal = tablesRefusalRead(of: error)
    let rowIDs = refusal.rowIds ?? []
    switch refusal.code {
    case .unconvertibleValues:
      held = .convert(count: refusal.count ?? 0, examples: refusal.examples ?? [], rowIDs: rowIDs)
    case .emptyRequiredCells, .repeatedValues:
      held = .onSwitch(sentence: tablesRefusalMessage(refusal), rowIDs: rowIDs)
    default:
      held = .other(tablesRefusalMessage(refusal))
    }
  }

  /// Swaps a column with its neighbour; `by` is -1 for up and 1 for down.
  func move(_ client: TablesClient, detail: TableDetail, column: TableColumn, by step: Int) async -> Bool {
    var order = detail.liveColumns.map(\.id)
    guard let from = order.firstIndex(of: column.id), order.indices.contains(from + step), !busy else {
      return false
    }
    order.swapAt(from, from + step)
    return await change { _ = try await client.reorderColumns(detail.table.id, order) }
  }

  /// Moves a column to where another one stands.
  func move(_ client: TablesClient, detail: TableDetail, column: TableColumn, onto target: TableColumn) async -> Bool {
    let order = TableGridShape.moved(detail.liveColumns.map(\.id), column.id, onto: target.id)
    return await change { _ = try await client.reorderColumns(detail.table.id, order) }
  }

  /// The sentence of a refusal the sheet is not open to show.
  var refusal: String? {
    if case .other(let sentence)? = held { return sentence }
    return nil
  }

  /// Removes a column; its values are kept for 30 days.
  func remove(_ client: TablesClient, tableID: String, column: TableColumn) async -> Bool {
    await change { _ = try await client.removeColumn(tableID, column.id) }
  }

  private func change(_ request: () async throws -> Void) async -> Bool {
    guard !busy else { return false }
    busy = true
    held = nil
    defer { busy = false }
    do {
      try await request()
      return true
    } catch {
      held = .other(tablesRefusalMessage(tablesRefusalRead(of: error)))
      return false
    }
  }
}

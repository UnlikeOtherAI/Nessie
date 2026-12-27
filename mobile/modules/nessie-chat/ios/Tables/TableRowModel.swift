import NessieUI
import SwiftUI

/// One row on a phone: the table, the row, what was typed over it, and what the server answered.
@MainActor
final class TableRowModel: ObservableObject {
  enum Phase {
    case loading
    case failed(String)
    /// The row is not there any more.
    case gone
    case shown(TableDetail, TableRow)
    /// This person deleted it, and can undo that.
    case deleted
  }

  @Published var phase: Phase = .loading
  struct Draft {
    let text: String
    let original: TableRow
  }

  /// Each field may have been started before a different live refresh.
  @Published private(set) var edits: [String: Draft] = [:]
  /// The sentence under a field the server or this phone refused, by column key.
  @Published var problems: [String: String] = [:]
  /// A sentence for a failure no field carries.
  @Published var problem: String?
  /// Someone changed the row first: the sentence, and this person's values to send again.
  @Published var conflict: String?
  @Published var busy = false
  @Published var toast: NessieToast?

  private var mine: [String: Any] = [:]

  let tableID: String
  let rowID: String
  private let client: TablesClient

  init(client: TablesClient, tableID: String, rowID: String) {
    self.client = client
    self.tableID = tableID
    self.rowID = rowID
  }

  /// A pull or a retry: asks the server even within moments of the last read.
  func refresh() async {
    client.api.noteMutation()
    await load()
  }

  /// Someone wrote to the table: the row is read again, keeping what is being typed.
  func liveRefresh() async {
    guard case .shown = phase, !busy else { return }
    await load()
  }

  func load() async {
    showKept()
    do {
      let detail = try await client.detail(tableID)
      let answer = try await client.query(tableID, query(detail))
      guard !Task.isCancelled, client.api.isActive else { return }
      if case .records(let rows, _, _, _) = answer, let row = rows.first {
        phase = .shown(detail, row)
      } else {
        phase = .gone
      }
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      let sentence = tablesRefusalMessage(tablesRefusalRead(of: error))
      if case .shown = phase, !readAccessLost(error) { problem = sentence } else { phase = .failed(sentence) }
    }
  }

  private func query(_ detail: TableDetail) -> TableQueryDocument {
    let filter = TablePredicate.field(
      TableFieldPredicate(field: "id", comparison: .equals, value: .string(rowID)))
    return .records(TableRecordsQuery(from: detail.table.key, filter: filter, order: [], take: 1))
  }

  /// The row as last read on this device, shown while it is read again.
  private func showKept() {
    if case .shown = phase { return }
    guard let detail = client.keptDetail(tableID),
      case .records(let rows, _, _, _) = client.keptQuery(tableID, query(detail)), let row = rows.first
    else { return }
    phase = .shown(detail, row)
  }

  /// The editor text of a column: what was typed, else what is stored.
  func text(_ column: TableColumn, _ row: TableRow) -> String {
    edits[column.key]?.text ?? tableEditText(column.style, row.values[column.key] ?? .null, locale: chatLocale())
  }

  func set(_ column: TableColumn, _ text: String) {
    guard case .shown(_, let row) = phase else { return }
    let original = edits[column.key]?.original ?? row
    edits[column.key] = Draft(text: text, original: original)
    problems[column.key] = nil
  }

  /// Sends every field that changed, as one update naming the version the person saw.
  func save() async {
    guard case .shown(let detail, let row) = phase, !busy else { return }
    var values: [String: Any] = [:]
    var version = row.version
    var refused: [String: String] = [:]
    for column in detail.liveColumns {
      guard let draft = edits[column.key] else { continue }
      switch tableCellInput(column.style, draft.text, locale: chatLocale()) {
      case .value(let value):
        if let base = tableEditBase(draft.original, latest: row, key: column.key, value: value) {
          version = min(version, base.version)
          values[column.key] = value.wire
        }
      case .refused(let code):
        refused[column.key] = tablesValueRefusal(code, style: column.style)
      }
    }
    problems = refused
    guard refused.isEmpty else { return }
    guard !values.isEmpty else {
      edits = [:]
      return
    }
    await update(values, version: version)
  }

  /// "Use mine": this person's values over the row as it is now.
  func useMine() async {
    guard case .shown(_, let row) = phase, !busy, !mine.isEmpty else { return }
    conflict = nil
    await update(mine, version: row.version)
  }

  private func update(_ values: [String: Any], version: Int) async {
    guard case .shown(let detail, _) = phase else { return }
    busy = true
    problem = nil
    conflict = nil
    defer { busy = false }
    do {
      let change: [String: Any] = ["id": rowID, "values": values, "ifVersion": version]
      let body: [String: Any] = ["table": detail.table.key, "mode": "update", "rows": [change]]
      let answer = try await client.write(tableID, body)
      guard let outcome = answer.outcomes.first else {
        problem = tablesText("save.noAnswer")
        return
      }
      if outcome.isAccepted {
        edits = [:]
        mine = [:]
        await load()
        toast = NessieToast(tablesText("phone.saved"))
      } else {
        refuse(outcome, values: values, detail: detail)
      }
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  private func refuse(_ outcome: TableRowOutcome, values: [String: Any], detail: TableDetail) {
    if outcome.error?.code == TableRefusalCode.versionConflict.rawValue, let current = outcome.current {
      // The row now shows theirs; mine wait for "Use mine".
      mine = values
      edits = [:]
      phase = .shown(detail, current)
      conflict = outcome.currentBy.map { tablesText("query.conflict.named", ["name": tablesActorName($0)]) }
        ?? tablesText("conflict.title")
      return
    }
    // A refusal's path ends in the column it names: `/rows/0/values/email`.
    let key = outcome.error?.path.split(separator: "/").last.map(String.init) ?? ""
    if let column = detail.liveColumns.first(where: { $0.key == key }), let code = outcome.error?.code {
      problems[column.key] = tablesValueRefusal(code, style: column.style)
    } else {
      problem = tablesRefusalMessage(tablesOutcomeRefusal(outcome))
    }
  }

  /// To the bin, where it is kept for 30 days.
  func delete() async {
    await write(mode: "delete") { phase = .deleted }
  }

  /// Undo of this person's delete.
  func restore() async {
    await write(mode: "restore") {}
    if problem == nil { await load() }
  }

  private func write(mode: String, then: () -> Void) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let detail = try await client.detail(tableID)
      let answer = try await client.write(tableID, ["table": detail.table.key, "mode": mode, "ids": [rowID]])
      if let outcome = answer.outcomes.first, outcome.isAccepted {
        then()
      } else {
        problem = tablesRefusalMessage(answer.outcomes.first.flatMap { tablesOutcomeRefusal($0) })
      }
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }
}

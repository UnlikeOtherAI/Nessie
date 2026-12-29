import Foundation

/// The writes a grid makes, one at a time and in the order they were made, so a second change of a row
/// names the version the first one answered with instead of being refused as someone else's
/// (`useRowWrites.ts` on the web). Nothing waits for the rows to be read again: `settled` is called
/// once, after the last write of a run. The same rules live in tables/TableRowWrites.kt.
@MainActor
final class TableRowWrites {
  /// What the server answered to one changed cell.
  enum Answer {
    case saved(version: Int)
    /// Someone changed the row first: the row as it is now, and who that was.
    case theirs(TableRow, TableActor?)
    case refused(String)
  }

  /// What became of a block of rows.
  struct BlockAnswer {
    var accepted: [String: Int] = [:]
    var made: [TableRow] = []
    var refused = 0
    /// The write itself failed, and why.
    var failure: String?
  }

  /// The most rows one call takes (`maxRowsPerWrite`).
  static let rowsPerCall = 500

  private let client: TablesClient
  private let tableID: String
  private let settled: () async -> Void
  private var last: Task<Void, Never>?
  private var waiting = 0
  /// The version each row's last accepted write answered with, before any read brings it back.
  private var versions: [String: Int] = [:]

  init(client: TablesClient, tableID: String, settled: @escaping () async -> Void) {
    self.client = client
    self.tableID = tableID
    self.settled = settled
  }

  /// Runs one piece of work after the ones before it.
  func inTurn(_ work: @escaping @MainActor () async -> Void) {
    let before = last
    waiting += 1
    last = Task {
      await before?.value
      await work()
      waiting -= 1
      if waiting == 0 { await settled() }
    }
  }

  private func version(of row: TableRow) -> Int { max(row.version, versions[row.id] ?? 0) }

  private func remember(_ rowID: String, _ version: Int?) {
    if let version { versions[rowID] = max(version, versions[rowID] ?? 0) }
  }

  /// One changed cell, naming the version of the row the person saw.
  func change(_ row: TableRow, _ column: TableColumn, _ value: TableCellValue, table: String) async -> Answer {
    let update: [String: Any] = ["id": row.id, "values": [column.key: value.wire], "ifVersion": version(of: row)]
    do {
      let result = try await client.write(tableID, ["table": table, "mode": "update", "rows": [update]])
      guard let outcome = result.outcomes.first else { return .refused(tablesText("save.noAnswer")) }
      if outcome.isAccepted, let version = outcome.version {
        remember(row.id, version)
        return .saved(version: version)
      }
      if outcome.error?.codeValue == .versionConflict, let current = outcome.current {
        // Only "Use mine" may retry against this version. Queued edits keep theirs.
        return .theirs(current, outcome.currentBy)
      }
      guard let error = outcome.error else { return .refused(tablesText("save.noAnswer")) }
      return .refused(tablesValueRefusal(error.code, style: column.style))
    } catch {
      return .refused(tablesRefusalMessage(tablesRefusalRead(of: error), target: column.type.refusalTarget))
    }
  }

  /// A pasted or cleared block: one update for every row it lands on. Rows someone changed meanwhile
  /// are left as they are and counted.
  func change(_ updates: [TablePastePlan.Update], table: String) async -> BlockAnswer {
    var answer = BlockAnswer()
    for start in stride(from: 0, to: updates.count, by: Self.rowsPerCall) {
      let rows = updates[start..<min(start + Self.rowsPerCall, updates.count)].map { update -> [String: Any] in
        ["id": update.row.id, "values": update.values.mapValues(\.wire), "ifVersion": version(of: update.row)]
      }
      do {
        let result = try await client.write(tableID, ["table": table, "mode": "update", "rows": rows])
        for outcome in result.outcomes where outcome.isAccepted {
          guard let id = outcome.id, let version = outcome.version else { continue }
          remember(id, version)
          answer.accepted[id] = version
        }
        answer.refused += result.refused
      } catch {
        answer.failure = tablesRefusalMessage(tablesRefusalRead(of: error))
        return answer
      }
    }
    return answer
  }

  /// New rows, with what they hold.
  func add(_ rows: [[String: TableCellValue]], table: String) async -> BlockAnswer {
    var answer = BlockAnswer()
    for start in stride(from: 0, to: rows.count, by: Self.rowsPerCall) {
      let chunk = Array(rows[start..<min(start + Self.rowsPerCall, rows.count)])
      let body = chunk.map { ["values": $0.mapValues(\.wire)] }
      do {
        let result = try await client.write(tableID, ["table": table, "mode": "insert", "rows": body])
        for (index, outcome) in result.outcomes.enumerated() where chunk.indices.contains(index) {
          if outcome.isAccepted, let id = outcome.id, let version = outcome.version {
            answer.made.append(TableRow(id: id, version: version, values: chunk[index]))
          } else if chunk.count == 1 {
            answer.failure = tablesRefusalMessage(tablesOutcomeRefusal(outcome))
          }
        }
        answer.refused += result.refused
      } catch {
        answer.failure = tablesRefusalMessage(tablesRefusalRead(of: error))
        return answer
      }
    }
    return answer
  }
}

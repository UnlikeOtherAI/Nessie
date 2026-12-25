import Foundation

// The cells this device has changed that a read has not brought back yet (`cell-overlay.ts` on the web).
// The grid draws a change the moment it is made and saves it behind; until the rows are read again the
// value shown is the one typed, whatever an earlier read still holds. A cell leaves once a read carries
// its row at the version the save answered with, or at once when the save was refused.
// The same rules live in tables/TableCellOverlay.kt.

struct TableCellOverlay: Equatable {
  /// One changed cell: the value shown, which change it was, and the version its save answered with.
  struct Pending: Equatable {
    let value: TableCellValue
    let change: Int
    var savedAt: Int?

    /// A read has caught up: its row is at or past the version the save answered with.
    func isCaughtUp(by row: TableRow) -> Bool { savedAt.map { row.version >= $0 } ?? false }
  }

  private(set) var cells: [String: [String: Pending]] = [:]

  var isEmpty: Bool { cells.isEmpty }

  /// The cell is waiting for its save to be answered.
  func isWaiting(_ rowID: String, _ key: String) -> Bool {
    cells[rowID]?[key].map { $0.savedAt == nil } ?? false
  }

  /// Shows a value in this cell now; a later change to the same cell replaces it.
  mutating func put(_ rowID: String, _ key: String, _ value: TableCellValue, change: Int) {
    cells[rowID, default: [:]][key] = Pending(value: value, change: change)
  }

  /// The save of a change was accepted: shown until a read carries that version.
  mutating func saved(_ rowID: String, _ key: String, change: Int, version: Int) {
    guard cells[rowID]?[key]?.change == change else { return }
    cells[rowID]?[key]?.savedAt = version
  }

  /// The save of a change was refused: the cell shows what the rows hold again.
  mutating func drop(_ rowID: String, _ key: String, change: Int) {
    guard cells[rowID]?[key]?.change == change else { return }
    remove(rowID, key)
  }

  /// Someone else's change was found first: the cell shows theirs until a read brings it.
  mutating func yield(_ rowID: String, _ key: String, change: Int, to row: TableRow) {
    guard cells[rowID]?[key]?.change == change else { return }
    cells[rowID]?[key] = Pending(value: row.values[key] ?? .null, change: change, savedAt: row.version)
  }

  /// Leaves out the cells a read has caught up with.
  mutating func prune(_ rows: [TableRow]) {
    guard !isEmpty else { return }
    for row in rows {
      for (key, pending) in cells[row.id] ?? [:] where pending.isCaughtUp(by: row) { remove(row.id, key) }
    }
  }

  private mutating func remove(_ rowID: String, _ key: String) {
    cells[rowID]?[key] = nil
    if cells[rowID]?.isEmpty == true { cells[rowID] = nil }
  }

  /// The rows as the person sees them: each read row with this device's changes over it. A row carries
  /// the version its last save answered with, which is the one the next save of it must name.
  func applied(to rows: [TableRow]) -> [TableRow] {
    guard !isEmpty else { return rows }
    return rows.map { row in
      guard let held = cells[row.id]?.filter({ !$0.value.isCaughtUp(by: row) }), !held.isEmpty else { return row }
      var values = row.values
      var version = row.version
      for (key, pending) in held {
        values[key] = pending.value
        version = max(version, pending.savedAt ?? 0)
      }
      return TableRow(id: row.id, version: version, values: values)
    }
  }
}

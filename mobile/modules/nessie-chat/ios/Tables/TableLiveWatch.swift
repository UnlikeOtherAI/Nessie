import SwiftUI

// What a change by someone else shows: the changed rows light once, and while an agent's writes are
// arriving a line names it (`live-changes.ts` on the web).

/// The history entries this device's row writes appended: their echo lights and names nothing.
@MainActor enum TablesOwnWrites {
  private static var seqs: Set<Int> = []

  static func note(_ seq: Int?) {
    if let seq { seqs.insert(seq) }
  }

  static func contains(_ seq: Int) -> Bool { seqs.contains(seq) }
}

@MainActor final class TableLiveWatch: ObservableObject {
  /// The agent whose writes are arriving, from the latest history entry.
  @Published private(set) var agent: String?
  /// The cells that just changed: the keys of their columns, by row.
  @Published private(set) var cells: [String: Set<String>] = [:]
  /// The rows with a cell that just changed.
  var lit: Set<String> { Set(cells.keys) }

  /// How long after a change arrives a read still counts as that change.
  private static let window: TimeInterval = 10
  private var heardAt: Date?
  private var naming: Task<Void, Never>?
  private var fading: Task<Void, Never>?

  /// `table.changed` carried this history entry.
  func heard(_ seq: Int, client: TablesClient, tableID: String) {
    guard !TablesOwnWrites.contains(seq) else { return }
    heardAt = Date()
    naming?.cancel()
    naming = Task { [weak self] in
      do {
        let latest = try await client.history(tableID, cursor: nil).entries.first
        guard !Task.isCancelled else { return }
        let name = latest?.actor.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let agentWrote = latest.map { $0.seq >= seq && $0.actor.kind == "agent" } ?? false
        self?.agent = agentWrote && !name.isEmpty ? name : nil
        try await Task.sleep(for: .seconds(20))
        self?.agent = nil
      } catch {
        if Task.isCancelled { return }
        NSLog("[NessieTables] Who is writing was not read: %@", error.localizedDescription)
        self?.agent = nil
      }
    }
  }

  /// The rows were read again: those on screen both times whose values moved on light up.
  func changed(from before: [TableRow], to after: [TableRow]) {
    guard let heardAt, Date().timeIntervalSince(heardAt) <= Self.window else { return }
    let previous = Dictionary(before.map { ($0.id, $0) }) { first, _ in first }
    var moved: [String: Set<String>] = [:]
    for row in after {
      guard let was = previous[row.id], was.version != row.version else { continue }
      let keys = Set(row.values.keys).union(was.values.keys)
        .filter { (row.values[$0] ?? .null) != (was.values[$0] ?? .null) }
      if !keys.isEmpty { moved[row.id] = keys }
    }
    guard !moved.isEmpty else { return }
    cells = moved
    fading?.cancel()
    fading = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(1200)) } catch { return }
      self?.cells = [:]
    }
  }
}

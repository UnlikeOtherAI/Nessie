import NessieUI
import SwiftUI

/// What the Tables list shows between reads.
struct TablesListState: Hashable {
  var tables: [TableListItem]
  var database: TableDatabaseState
  /// Present for organisation owners and admins only.
  var failureCode: TableDatabaseFailure?
  var limits: TableLimits
  /// The bin holds a deleted table.
  var hasDeleted: Bool
  /// A create could not reach or make the database: the "couldn't create your table" screen.
  var createFailed: Bool

  /// The database is still being made, and the first table with it.
  var isGettingReady: Bool { database == .creating }
}

/// The Tables list, its states and the first table's creation. Listing never creates a database;
/// creating the first table does, and while that is being made the list is read again every two seconds.
@MainActor
final class TablesListModel: ObservableObject {
  @Published var phase: NessieLoadPhase<TablesListState> = .loading
  /// A read that failed under a list still shown.
  @Published var problem: String?
  /// The sentence for a create that was refused, shown under the New table sheet's fields.
  @Published var createProblem: String?
  /// The database is being made for a create on its way: the sheet closes and the list says so.
  @Published var preparing = false
  @Published var creating = false
  /// Why creation failed when the database itself could not be made.
  private var createUnavailable = false
  private static let readyWaits = 60

  func load(_ client: TablesClient, projectID: String?) async {
    if case .loaded = phase {} else if let list = client.keptList(projectID: projectID) {
      phase = .loaded(TablesListState(
        tables: list.tables, database: list.database, failureCode: list.failureCode, limits: list.limits,
        hasDeleted: client.keptBin()?.deletedTables.isEmpty == false, createFailed: createUnavailable))
    } else {
      phase = .loading
    }
    do {
      // Tables is off for this deployment until `features.tables` says otherwise.
      async let enabled = client.isEnabled()
      async let listed = client.list(projectID: projectID)
      async let bin = client.bin()
      guard try await enabled else {
        phase = .failed(tablesText("refusals.not_available"))
        return
      }
      let (list, deleted) = try await (listed, bin)
      guard !Task.isCancelled, client.api.isActive else { return }
      problem = nil
      phase = .loaded(TablesListState(
        tables: list.tables, database: list.database, failureCode: list.failureCode, limits: list.limits,
        hasDeleted: !deleted.deletedTables.isEmpty, createFailed: createUnavailable))
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      let sentence = tablesRefusalMessage(tablesRefusalRead(of: error))
      if case .loaded = phase, !readAccessLost(error) { problem = sentence } else { phase = .failed(sentence) }
    }
  }

  /// Reads the list, and while the team's database is being made, reads it again every two seconds.
  func follow(_ client: TablesClient, projectID: String?) async {
    var waits = 0
    while !Task.isCancelled {
      await load(client, projectID: projectID)
      guard case .loaded(let state) = phase, state.isGettingReady, waits < Self.readyWaits else { return }
      waits += 1
      do { try await Task.sleep(for: .seconds(2)) } catch { return }
    }
  }

  /// The three columns a new table starts with, named in the person's language.
  private static var starterColumns: [[String: Any]] {
    [
      ["kind": "text", "name": tablesText("starter.name")],
      ["kind": "text", "name": tablesText("starter.notes"), "options": ["format": "multiline"]],
      ["kind": "boolean", "name": tablesText("starter.done")]
    ]
  }

  /// Makes a new table. The first one also makes the team's database.
  /// Answers the table when it was made, and nil with `createProblem` set when it was refused.
  func create(
    _ client: TablesClient, name: String, description: String, projectID: String?
  ) async -> TableDetail? {
    guard !creating else { return nil }
    creating = true
    createProblem = nil
    preparing = false
    defer {
      creating = false
      preparing = false
    }
    do {
      let made = try await client.create(
        name: name, description: description.isEmpty ? nil : description, projectID: projectID,
        columns: Self.starterColumns, onWaiting: { self.preparing = true })
      createUnavailable = false
      return made
    } catch {
      let refusal = tablesRefusalRead(of: error)
      createProblem = tablesRefusalMessage(refusal)
      // The database could not be made: the list says so in its own words.
      if refusal.code?.isUnavailable == true {
        createUnavailable = true
        await load(client, projectID: projectID)
      }
      return nil
    }
  }
}

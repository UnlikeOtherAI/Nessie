import SwiftUI

/// Calls `changed` when `table.changed` names this table on the activity socket, and after the socket
/// reconnects. A burst of writes is read once.
struct TableLiveChanges: ViewModifier {
  let client: TablesClient
  let tableID: String
  /// Each change's history entry, as it arrives.
  var heardEntry: (Int) -> Void = { _ in }
  let changed: () -> Void

  @Environment(\.scenePhase) private var scenePhase
  @State private var heard = 0

  func body(content: Content) -> some View {
    content
      .task(id: scenePhase) {
        guard scenePhase == .active else { return }
        await follow()
      }
      .task(id: heard) {
        guard heard > 0 else { return }
        do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
        changed()
      }
  }

  /// The team scope comes with the organisation's: the server adds this session's own team to it.
  @MainActor private func follow() async {
    let api = client.api
    await followActivity(
      api: api, scopes: [["kind": "organization", "organizationId": api.drafts.scope.organization]],
      wanted: { event, data in
        guard event == "table.changed", data["tableId"].text == tableID else { return false }
        if case .number(let seq) = data["seq"] { heardEntry(Int(seq)) }
        return true
      },
      changed: { heard += 1 })
  }
}

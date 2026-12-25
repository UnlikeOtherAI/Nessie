import NessieUI
import SwiftUI

/// The viewer's own project tool connection: signing in again, and removing it.
struct TicketsAccountBlock: View {
  let session: AdminSession
  let connectionID: String
  let onGone: () -> Void

  @State private var removing = false
  @StateObject private var write = AppsWrite()

  var body: some View {
    AppsRead(
      session, key: "tickets-\(connectionID)",
      fallback: adminText("settingsConnections.accountPage.loadError")
    ) {
      try await session.get("/api/v1/tasks/board-sources/connections")
    } content: { data, _ in
      if let row = data.items.first(where: { $0.id == connectionID && $0["isOwnedByViewer"].yes }) {
        controls(row)
      }
    }
  }

  private func providerName(_ key: String) -> String {
    switch key {
    case "jira": return "Jira"
    case "linear": return "Linear"
    case "trello": return "Trello"
    default: return "GitHub"
    }
  }

  private func controls(_ row: ChatValue) -> some View {
    let remove = adminText("settingsConnections.projectTools.remove")
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if row["authMethod"].text == "oauth" {
        AppsAction(
          title: adminText("settingsConnections.projectTools.reconnect"), variant: .primary,
          disabled: write.busy
        ) { reconnect(row) }
      }
      AppsFailure(message: write.failure)
      AppsAction(title: remove, destructive: true, disabled: write.busy) { removing = true }
    }
    .nessieConfirm(
      adminText(
        "settingsConnections.projectTools.removeTitle",
        ["provider": providerName(row["provider"].text)]),
      isPresented: $removing, message: adminText("settingsConnections.projectTools.removeBody"),
      confirmTitle: remove, cancelTitle: adminText("common.cancel")
    ) { delete(row) }
  }

  private func reconnect(_ row: ChatValue) {
    write.run(session, fallback: adminText("settingsConnections.projectTools.connectError")) {
      let answer = try await session.post(
        "/api/v1/tasks/board-sources/connections/\(adminSegment(row["provider"].text))/start",
        ["reauthorizeConnectionId": row.id, "externalBrowser": true])
      session.openExternal(answer["authorizeUrl"].text)
    }
  }

  private func delete(_ row: ChatValue) {
    write.run(session, fallback: adminText("settingsConnections.projectTools.removeError")) {
      try await session.delete("/api/v1/tasks/board-sources/connections/\(adminSegment(row.id))")
      onGone()
    }
  }
}

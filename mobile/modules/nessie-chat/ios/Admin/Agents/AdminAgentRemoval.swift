import NessieUI
import SwiftUI

/// The documents an agent's deletion takes with it, saved as one ZIP first.
enum AdminAgentBackup {
  static func prepare(_ session: AdminSession, agent: AdminAgentRecord) async throws -> URL {
    let spaces = try await session.get(AdminAgentPath.agent(agent.id, "/deletion-documents")).items
    var pages: [DocsPage] = []
    for space in spaces where !space.id.isEmpty {
      let found = try await DocsAPI.pages(session.api, spaceID: space.id)
      // A list shorter than the server counted would leave files behind unnoticed.
      guard found.count >= space["pageCount"].count else {
        throw ChatFailure(message: adminText("agents.list.downloadDocumentsFailed"))
      }
      pages += found.filter { ($0.parentID ?? "").isEmpty }
    }
    return try await DocsDownload.prepare(session.api, pages: pages)
  }
}

extension View {
  /// Asks before an agent goes, in a sheet that also offers its documents.
  func adminAgentRemoval(
    _ session: AdminSession, agent: Binding<AdminAgentRecord?>, onDeleted: @escaping () -> Void
  ) -> some View {
    let name = agent.wrappedValue?.name ?? ""
    return nessieSheet(
      adminText("agents.list.deleteTitleNamed", ["name": name]), isPresented: agent.adminAgentShown()
    ) {
      if let chosen = agent.wrappedValue {
        AdminAgentRemoval(session: session, agent: chosen) {
          agent.wrappedValue = nil
          onDeleted()
        }
      }
    }
  }
}

/// Deleting an agent, with its documents offered as a ZIP before anything is gone.
private struct AdminAgentRemoval: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let onDeleted: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var saved = false
  @State private var shared: DocsSharedFile?

  private var downloading: Bool { actions.busy == "backup" }

  private var downloadTitle: String {
    if downloading { return adminText("agents.list.preparingZip") }
    if saved { return adminText("agents.list.downloadAgain") }
    return actions.failed == "backup"
      ? adminText("agents.list.retryDocumentsZip") : adminText("agents.list.downloadDocumentsZip")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(adminText("agents.list.deleteWarning", ["name": agent.name]), tone: .warning)
      AdminAgentProblem(actions: actions)
      NessieButton(downloadTitle, icon: .download, fullWidth: true, isLoading: downloading) { backUp() }
        .disabled(actions.busy != nil)
      if saved { NessieNotice(adminText("agents.list.zipStarted")) }
      NessieButton(
        adminText("agents.list.deleteAgent"), variant: .primary, destructive: true, fullWidth: true,
        isLoading: actions.busy == "delete"
      ) { remove() }
        .disabled(actions.busy != nil)
    }
    .nessiePageMargin()
    .interactiveDismissDisabled(actions.busy != nil)
    .sheet(item: $shared) { DocsShareSheet(url: $0.url) }
  }

  private func backUp() {
    actions.run("backup", session, fallback: adminText("agents.list.downloadDocumentsFailed")) {
      shared = DocsSharedFile(url: try await AdminAgentBackup.prepare(session, agent: agent))
      saved = true
    }
  }

  private func remove() {
    actions.run("delete", session, fallback: adminText("agents.list.deleteFailed")) {
      try await session.delete(AdminAgentPath.agent(agent.id) + "?deleteDocuments=true")
      onDeleted()
    }
  }
}

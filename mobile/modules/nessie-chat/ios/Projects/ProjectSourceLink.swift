import NessieUI
import SwiftUI

/// `/projects/:projectId/settings?section=sources&source=…` — the link of a board-source alert. It names
/// the source and not its board, so this reads the board and goes on to its Sources tab, as the web does.
struct ProjectSourceLinkPage: View {
  let api: ChatAPI
  let projectID: String
  let sourceID: String
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<Void> = .loading
  @State private var attempt = 0

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieLoadState(phase, skeleton: .detail, retry: {
        phase = .loading
        attempt += 1
      }, content: { _ in NessieSkeleton(.detail) })
    }
    .navigationTitle(projectsText("boardSettings.title"))
    .task(id: attempt) { await read() }
  }

  @MainActor private func read() async {
    do {
      let source = try await api.get(
        "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/sources/" + ClientsLink.segment(sourceID),
        forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      let board = source["boardId"].text
      navigate(board.isEmpty
        ? ProjectsRoute.project(projectID, tab: "settings") + "?section=boards"
        : ProjectsRoute.boardSettings(projectID, board, tab: "sources") + "&source=" + ClientsLink.segment(sourceID))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("A linked source was not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("boardSettings.sourcesError"))
    }
  }
}

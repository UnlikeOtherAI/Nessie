import NessieUI
import OSLog
import SwiftUI

/// Settings › General's last section, as the web words it: what deleting does, and, when the server
/// refuses, every reason at once with the place that fixes it.
struct ProjectDeleteSection: View {
  let api: ChatAPI
  let projectID: String
  let name: String
  let navigate: (String) -> Void

  private struct Block: Identifiable {
    let id: String
    let sentence: String
    var doorway: String?
    var path = ""
  }

  @State private var confirming = false
  @State private var deleting = false
  @State private var blocks: [Block] = []

  var body: some View {
    if !blocks.isEmpty {
      NessieNotice(
        ([projectsText("projectSettings.delete.blocked")] + blocks.map(\.sentence)).joined(separator: "\n"),
        tone: .danger
      )
      .nessiePageMargin()
    }
    NessieSection(
      projectsText("projectSettings.delete.title"), footer: projectsText("projectSettings.delete.description")
    ) {
      ForEach(blocks.filter { $0.doorway != nil }) { block in
        NessieListRow(block.doorway ?? "", accessory: .chevron) { navigate(block.path) }
      }
      NessieListRow(
        projectsText("projectSettings.delete.action"), leading: .icon(.trash, tone: .danger), destructive: true
      ) { if !deleting { confirming = true } }
    }
    .nessieConfirm(
      projectsText("projectSettings.delete.confirmTitle", ["name": name]), isPresented: $confirming,
      message: projectsText("projectSettings.delete.confirmBody"),
      confirmTitle: projectsText("common.delete"), cancelTitle: projectsText("common.cancel")
    ) { Task { await delete() } }
  }

  @MainActor private func delete() async {
    guard !deleting else { return }
    deleting = true
    defer { deleting = false }
    blocks = []
    do {
      _ = try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID), "DELETE")
      navigate("/projects")
    } catch {
      ProjectWriter.log.notice("A project was not deleted: \(error.localizedDescription, privacy: .public)")
      blocks = reasons(error as? ChatFailure)
    }
  }

  /// One line per blocking family; a refusal without that list is still said, in one line.
  private func reasons(_ failure: ChatFailure?) -> [Block] {
    let named = failure?.details["blocks"].items ?? []
    if !named.isEmpty {
      var seen = Set<String>()
      return named.map { block($0["code"].text) }.filter { seen.insert($0.id).inserted }
    }
    let key = failure?.code == "PROJECT_NOT_EMPTY" ? "notEmpty" : "failed"
    return [Block(id: key, sentence: projectsText("projectSettings.delete." + key))]
  }

  private func block(_ code: String) -> Block {
    switch code {
    case "PROJECT_HAS_KNOWLEDGE":
      return Block(
        id: code, sentence: projectsText("projectSettings.delete.hasDocuments"),
        doorway: projectsText("projectSettings.delete.openDocuments"),
        path: ProjectsRoute.project(projectID, tab: "docs"))
    case "PROJECT_HAS_EXECUTORS":
      return Block(
        id: code, sentence: projectsText("projectSettings.delete.hasComputers"),
        doorway: projectsText("projectSettings.delete.openComputers"), path: "/admin/computers")
    case "PROJECT_HAS_EXTERNAL_TEAMS":
      return Block(id: code, sentence: projectsText("projectSettings.delete.mirrorsTeam"))
    default:
      return Block(id: "generic", sentence: projectsText("projectSettings.delete.genericBlock"))
    }
  }
}

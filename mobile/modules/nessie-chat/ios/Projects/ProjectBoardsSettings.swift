import NessieUI
import OSLog
import SwiftUI

/// Project settings › Boards: the boards that are open, the archived ones, and a new board with its
/// own icon and the columns it starts from.
struct ProjectBoardsSettings: View {
  let api: ChatAPI
  let projectID: String
  let boards: [ChatValue]
  let canModify: Bool
  var startsCreating = false
  let navigate: (String) -> Void

  @State private var archived: [ChatValue] = []
  @State private var creating = false
  @State private var saving = false
  @State private var name = ""
  @State private var icon = ""
  @State private var copyFrom = ""
  @State private var failure: String?

  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  private var path: String { "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards" }
  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieSection(projectsText("projectSettings.sectionLabels.boards")) {
      ForEach(boards, id: \.id) { board in
        row(board, detail: board["isDefault"].yes ? projectsText("boardDirectory.default") : nil)
      }
      if canModify {
        NessieListRow(projectsText("boards.create.title"), leading: .icon(.plus, tone: .accent)) {
          name = ""
          icon = ""
          copyFrom = ""
          failure = nil
          creating = true
        }
      }
    }
    .nessieSheet(
      projectsText("boards.create.title"),
      isPresented: Binding(get: { creating }, set: { if !saving { creating = $0 } }),
      subtitle: projectsText("boards.create.description"), size: .large,
      confirm: NessieSheetAction(
        projectsText("boards.create.submit"), disabled: trimmed.isEmpty || saving, isLoading: saving
      ) { Task { await create() } }
    ) { form.disabled(saving) }
    .task(id: projectID) {
      if startsCreating, canModify { creating = true }
      await readArchived()
    }
    if !archived.isEmpty {
      NessieSection(projectsText("boardRemoval.archivedBoards")) {
        ForEach(archived, id: \.id) { board in row(board, detail: nil) }
      }
    }
  }

  private func row(_ board: ChatValue, detail: String?) -> some View {
    let emoji = board["iconEmoji"].text
    return NessieListRow(
      (emoji.isEmpty ? "" : emoji + " ") + projectsBoardName(board), subtitle: detail,
      leading: .icon(.columns, tone: .accent), accessory: .chevron
    ) { navigate(ProjectsRoute.boardSettings(projectID, board.id)) }
  }

  private var form: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure { NessieNotice(failure, tone: .danger) }
      NessieFormField(projectsText("common.name"), isRequired: true) {
        NessieTextField(projectsText("boards.create.placeholder"), text: $name)
      }
      NessieFormField(projectsText("boardSettings.icon"), help: projectsText("boards.create.iconHelp")) {
        NessieTextField(projectsText("boardIcon.choose"), text: $icon)
      }
      NessieFormField(projectsText("boards.create.startingColumns")) {
        NessieSelect(
          projectsText("boards.create.startingColumns"), selection: $copyFrom,
          options: [NessieOption("", projectsText("boards.create.defaultColumns"))] + boards.map {
            NessieOption($0.id, projectsText("boards.create.copyColumns", ["name": projectsBoardName($0)]))
          })
      }
    }
    .nessiePageMargin()
  }

  private func create() async {
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    failure = nil
    defer { saving = false }
    var body: [String: Any] = ["name": trimmed]
    let emoji = icon.trimmingCharacters(in: .whitespacesAndNewlines)
    if !emoji.isEmpty { body["iconEmoji"] = emoji }
    if !copyFrom.isEmpty { body["copyColumnsFromBoardId"] = copyFrom }
    do {
      let created = try await api.get(path, "POST", body)
      creating = false
      if !created.id.isEmpty { navigate(ProjectsRoute.boardSettings(projectID, created.id)) }
    } catch {
      Self.log.notice("A board was not created: \(error.localizedDescription, privacy: .public)")
      failure = projectsText("boards.create.error")
    }
  }

  private func readArchived() async {
    do {
      let read = try await api.get(path + "?archived=true", forceNetwork: true).items
      guard !Task.isCancelled, api.isActive else { return }
      archived = read.filter { !$0["archivedAt"].text.isEmpty }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      Self.log.notice("Archived boards were not read: \(error.localizedDescription, privacy: .public)")
    }
  }
}

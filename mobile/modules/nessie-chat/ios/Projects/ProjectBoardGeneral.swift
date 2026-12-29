import NessieUI
import OSLog
import SwiftUI

/// The API counts UTF-16 units after trimming, including both halves of a surrogate pair.
enum BoardNameRule {
  case board, column

  func error(_ trimmed: String, required: Bool = true) -> String? {
    if required && trimmed.isEmpty {
      return projectsText(self == .board ? "boardSettings.nameRequired" : "boardSettings.columnNameRequired")
    }
    let limit = self == .board ? 120 : 80
    guard trimmed.utf16.count <= limit else {
      return projectsText("boardSettings.nameLimit", ["limit": String(limit)])
    }
    return nil
  }
}

/// The board's name, its icon and whether it opens first; below them, what removes it.
struct BoardGeneralTab: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded
  let navigate: (String) -> Void

  @State private var name = ""
  @State private var icon = ""

  var body: some View {
    if loaded.canModify {
      editor
      BoardProjectManagerSection(store: store, navigate: navigate)
      BoardRemovalSection(store: store, loaded: loaded, navigate: navigate)
    } else {
      NessieSection(
        projectsText("boardSettings.general"), footer: projectsText("boardSettings.readOnlyGeneralDescription")
      ) {
        NessieListRow(projectsBoardName(loaded.board), subtitle: loaded.board["isDefault"].yes
          ? projectsText("boardSettings.isDefault") : nil)
      }
    }
  }

  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var nameError: String? { BoardNameRule.board.error(trimmedName) }

  @ViewBuilder private var editor: some View {
    NessieFormField(
      projectsText("boardSettings.boardName"), isRequired: true, error: nameError
    ) {
      NessieTextField(projectsText("boardSettings.boardName"), text: $name, hasError: nameError != nil)
    }
    .nessiePageMargin()
    .task(id: loaded.board["name"].text + loaded.board["iconEmoji"].text) {
      name = loaded.board["name"].text
      icon = loaded.board["iconEmoji"].text
    }
    NessieFormField(projectsText("boardSettings.icon"), help: projectsText("boards.create.iconHelp")) {
      NessieTextField(projectsText("boardIcon.choose"), text: $icon)
    }
    .nessiePageMargin()
    NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: store.busy) {
      Task { await save() }
    }
    .disabled(nameError != nil)
    .nessiePageMargin()
    if loaded.board["isDefault"].yes {
      NessieNotice(projectsText("boardSettings.isDefault"), tone: .info).nessiePageMargin()
    } else if !loaded.managed {
      NessieButton(projectsText("boardSettings.makeDefault"), variant: .secondary, fullWidth: true) {
        Task { await update(["isDefault": true]) }
      }
      .disabled(store.busy)
      .nessiePageMargin()
    }
  }

  private func save() async {
    guard nameError == nil else { return }
    let emoji = icon.trimmingCharacters(in: .whitespacesAndNewlines)
    await update(["name": trimmedName, "iconEmoji": emoji.isEmpty ? NSNull() : emoji])
  }

  private func update(_ body: [String: Any]) async {
    await store.change(projectsText("boardSettings.saveError")) {
      _ = try await store.api.get(store.boardPath, "PATCH", body)
    }
  }
}

/// The board's one automation doorway: the ordinary Project Manager conversation about this board.
struct BoardProjectManagerSection: View {
  @ObservedObject var store: BoardSettingsStore
  let navigate: (String) -> Void
  @State private var opening = false
  @State private var failure: String?

  var body: some View {
    NessieSection(
      projectsText("boardSettings.projectManager"),
      footer: projectsText("boardSettings.projectManagerDescription")
    ) {
      NessieListRow(
        projectsText("boardSettings.askProjectManager"),
        action: opening ? nil : { Task { await open() } })
    }
    if let failure { NessieNotice(failure, tone: .danger).nessiePageMargin() }
  }

  @MainActor private func open() async {
    opening = true
    failure = nil
    defer { opening = false }
    do {
      let path = "/api/v1/messaging/projects/" + ClientsLink.segment(store.projectID)
        + "/boards/" + ClientsLink.segment(store.boardID) + "/project-manager"
      let channel = try await store.api.get(path, "POST", [:])["channel"].id
      guard !channel.isEmpty else { throw ChatFailure(message: "") }
      navigate("/channels/" + ClientsLink.segment(channel))
    } catch {
      ProjectWriter.log.notice("Project Manager was not opened: \(error.localizedDescription, privacy: .public)")
      failure = projectsText("boardSettings.projectManagerError")
    }
  }
}

/// Removing a board says first what happens to its tickets: deleted with it, kept read-only, or moved.
struct BoardRemovalSection: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded
  let navigate: (String) -> Void

  @State private var choosing = false
  @State private var confirming = false
  @State private var action = "archive"
  @State private var target = ""
  @State private var replacement = ""

  private var others: [ChatValue] { loaded.boards.filter { $0.id != store.boardID } }
  private var needsReplacement: Bool { loaded.board["isDefault"].yes && action != "move" }
  private var ready: Bool {
    (!needsReplacement || !replacement.isEmpty) && (action != "move" || !target.isEmpty)
  }
  private var lastBoard: Bool { !loaded.archived && others.isEmpty }

  var body: some View {
    NessieSection(
      footer: lastBoard ? projectsText("boardSettings.minimumBoard") : projectsText("boardRemoval.description")
    ) {
      NessieListRow(
        projectsText("boardSettings.deleteBoard"), leading: .icon(.trash, tone: .danger), destructive: true,
        action: lastBoard ? nil : {
          action = loaded.archived ? "delete" : "archive"
          choosing = true
        })
    }
    .nessieSheet(
      projectsText("boardRemoval.title", ["name": projectsBoardName(loaded.board)]), isPresented: $choosing,
      size: .large,
      confirm: NessieSheetAction(
        projectsText(action == "delete" ? "boardRemoval.continue" : "boardRemoval." + action),
        disabled: !ready || store.busy
      ) {
        if action == "delete" { confirming = true } else { Task { await remove() } }
      }
    ) {
      choices
        .nessieConfirm(
          projectsText("boardRemoval.confirmTitle", ["name": projectsBoardName(loaded.board)]),
          isPresented: $confirming, message: projectsText("boardRemoval.confirmBody"),
          confirmTitle: projectsText("boardRemoval.delete"), cancelTitle: projectsText("common.cancel")
        ) { Task { await remove() } }
    }
  }

  private var choices: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(
        projectsText("boardRemoval.ticketChoice"), help: projectsText("boardRemoval." + action + "Help")
      ) {
        NessieSelect(
          projectsText("boardRemoval.ticketChoice"), selection: $action,
          options: (loaded.archived ? ["delete", "move"] : ["delete", "archive", "move"])
            .map { NessieOption($0, projectsText("boardRemoval." + $0)) })
      }
      if action == "move" { boardChoice("boardRemoval.destination", $target) }
      if needsReplacement { boardChoice("boardRemoval.replacement", $replacement) }
    }
    .nessiePageMargin()
  }

  private func boardChoice(_ label: String, _ selection: Binding<String>) -> some View {
    NessieFormField(projectsText(label)) {
      NessieSelect(
        projectsText("boardRemoval.chooseBoard"), selection: selection,
        options: [NessieOption("", projectsText("boardRemoval.chooseBoard"))]
          + others.map { NessieOption($0.id, projectsBoardName($0)) })
    }
  }

  private func remove() async {
    var body: [String: Any] = ["action": action]
    if action == "delete" { body["confirmed"] = true }
    if action == "move" { body["targetBoardId"] = target }
    if loaded.board["isDefault"].yes { body["newDefaultBoardId"] = action == "move" ? target : replacement }
    let done = await store.change(projectsText("boardSettings.deleteError")) {
      _ = try await store.api.get(store.boardPath + "/remove", "POST", body)
    }
    if done {
      choosing = false
      navigate(ProjectsRoute.project(store.projectID, tab: "settings") + "?section=boards")
    }
  }
}

/// An archived board: its tickets, read-only, and the ways to move or delete them.
struct BoardArchivedSection: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var openTaskID: String?

  var body: some View {
    NessieNotice(projectsText("boardRemoval.archivedNotice"), tone: .info).nessiePageMargin()
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { tasks in
      NessieSection(projectsBoardName(loaded.board)) {
        ForEach(tasks, id: \.id) { task in
          NessieListRow(
            projectsTicketTitle(task),
            subtitle: projectsDetails(task["key"].text, projectsTypeName(task["type"])),
            leading: projectsTicketMark(task["type"]), accessory: .chevron
          ) { openTaskID = task.id }
        }
      }
    })
    .task(id: store.revision) { await read() }
    .sheet(item: Binding(get: { openTaskID.map { IdentifiableID(id: $0) } }, set: { openTaskID = $0?.id })) { item in
      ProjectTicketSheet(
        api: store.api, projectID: store.projectID, board: loaded.board, taskID: item.id, canWrite: false,
        onOpenRoute: navigate
      ) {
        openTaskID = nil
      }
    }
    if loaded.canModify { BoardRemovalSection(store: store, loaded: loaded, navigate: navigate) }
  }

  private func read() async {
    do {
      let tasks = try await store.api.get(store.boardPath + "/tasks", forceNetwork: true)["tasks"].items
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(tasks)
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      BoardSettingsStore.log.notice("Archived tickets were not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("board.tasksError"))
    }
  }
}

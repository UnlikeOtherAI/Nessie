import NessieUI
import SwiftUI

/// Settings › Computers: the machines shared with this project or its team. Sharing stays on the computer.
struct ProjectSettingsComputers: View {
  let writer: ProjectWriter
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<Held> = .loading
  @State private var sharing = false

  private struct Held {
    let shared: [ChatValue]
    let mine: [ChatValue]
  }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { held in
      NessieSection(
        projectsText("projectSettings.computers.title"), footer: projectsText("projectSettings.computers.description")
      ) {
        ForEach(held.shared, id: \.id) { computer in
          NessieListRow(
            computer["label"].text,
            subtitle: projectsText("computersHome.presence." + Self.presence(computer) + ".label"),
            leading: .icon(.computer, tone: .neutral), accessory: .chevron
          ) { open(computer.id) }
        }
        if held.shared.isEmpty {
          NessieEmptyState(projectsText("projectSettings.computers.empty"), icon: .computer)
        }
      }
      NessieSection {
        NessieListRow(projectsText("projectSettings.computers.share"), leading: .icon(.plus, tone: .accent)) {
          sharing = true
        }
      }
      .nessieSheet(projectsText("projectSettings.computers.share"), isPresented: $sharing) {
        NessieSection {
          ForEach(held.mine, id: \.id) { computer in
            NessieListRow(computer["label"].text, accessory: .chevron) {
              sharing = false
              open(computer.id, query: "?tab=people")
            }
          }
          if held.mine.isEmpty {
            NessieEmptyState(projectsText("projectSettings.computers.noPaired"), icon: .computer)
          }
          NessieListRow(projectsText("projectSettings.computers.all"), accessory: .chevron) {
            sharing = false
            navigate("/admin/computers")
          }
        }
      }
    })
    .task { await read() }
  }

  private static func presence(_ computer: ChatValue) -> String {
    switch computer["status"].text {
    case "online": return computer["ownerPausedAt"].text.isEmpty ? "online" : "ownerPaused"
    case "paused": return "paused"
    case "error": return "error"
    case "revoked": return "disconnected"
    default: return "offline"
    }
  }

  private func open(_ id: String, query: String = "") {
    navigate("/admin/computers/" + ClientsLink.segment(id) + query)
  }

  private func read() async {
    guard let shared = await writer.read("/api/v1/executors?projectId=" + ClientsLink.segment(writer.projectID)),
      let all = await writer.read("/api/v1/executors")
    else {
      if case .loading = phase { phase = .failed(projectsText("projectSettings.computers.loadError")) }
      return
    }
    phase = .loaded(Held(shared: shared.items, mine: all.items.filter { $0["pairedByViewer"].yes }))
  }
}

/// Settings › Verification: the deployed site a merged change is checked on.
struct ProjectSettingsVerification: View {
  @ObservedObject var writer: ProjectWriter
  let canModify: Bool

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var projects: [ChatValue] = []
  @State private var boards: [ChatValue] = []
  @State private var url = ""
  @State private var repository = ""
  @State private var sandboxProject = ""
  @State private var sandboxBoard = ""

  private var path: String { writer.path + "/live-verification" }
  private var typedURL: String { url.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var typedRepository: String { repository.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieLoadState(phase, skeleton: .detail, retry: { Task { await read() } }, content: { held in form(held) })
      .task(id: writer.revision) { await read() }
  }

  @ViewBuilder private func form(_ held: ChatValue) -> some View {
    let editable = canModify && held["canManage"] != .flag(false)
    Text(projectsText("verification.settingsHelp")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    if held["required"].yes {
      NessieNotice(projectsText("verification.required"), tone: .info).nessiePageMargin()
    }
    NessieFormField(projectsText("verification.environment"), isRequired: true) {
      NessieTextField("https://api.nessie.works", text: $url)
        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        .disabled(!editable)
    }
    .nessiePageMargin()
    NessieFormField(projectsText("verification.authority.repository")) {
      NessieTextField(projectsText("verification.authority.repository"), text: $repository)
        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        .disabled(!editable)
    }
    .nessiePageMargin()
    NessieFormField(projectsText("verification.sandboxProject")) {
      NessieSelect(
        projectsText("verification.sandboxProject"), selection: $sandboxProject,
        options: [NessieOption("", projectsText("verification.none"))]
          + projects.map { NessieOption($0.id, $0["name"].text) })
        .disabled(!editable)
    }
    .nessiePageMargin()
    .onChange(of: sandboxProject) { _, next in Task { await readBoards(next) } }
    if !sandboxProject.isEmpty {
      NessieFormField(projectsText("verification.sandboxBoard")) {
        NessieSelect(
          projectsText("verification.chooseBoard"), selection: $sandboxBoard,
          options: [NessieOption("", projectsText("verification.chooseBoard"))]
            + boards.filter { $0["managedSourceId"].text.isEmpty }.map { NessieOption($0.id, projectsBoardName($0)) })
          .disabled(!editable)
      }
      .nessiePageMargin()
    }
    if editable {
      NessieButton(projectsText("verification.save"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
        Task { await save() }
      }
      .disabled(typedURL.isEmpty || (!sandboxProject.isEmpty && sandboxBoard.isEmpty))
      .nessiePageMargin()
      if held["target"] != .null {
        NessieButton(projectsText("verification.clear"), variant: .secondary, fullWidth: true) {
          Task { await put(NSNull()) }
        }
        .disabled(writer.busy)
        .nessiePageMargin()
      }
    }
  }

  private func save() async {
    var target: [String: Any] = ["url": typedURL]
    if !typedRepository.isEmpty { target["forgejoRepository"] = typedRepository }
    if !sandboxProject.isEmpty { target["sandbox"] = ["projectId": sandboxProject, "boardId": sandboxBoard] }
    await put(target)
  }

  private func put(_ target: Any) async {
    await writer.change(projectsText("verification.saveError")) {
      _ = try await writer.api.get(path, "PUT", ["target": target])
    }
  }

  private func read() async {
    guard let held = await writer.read(path), let listed = await writer.read("/api/v1/tasks/projects") else {
      if case .loading = phase { phase = .failed(projectsText("verification.loadError")) }
      return
    }
    projects = listed.items
    let target = held["target"]
    url = target["url"].text
    repository = target["forgejoRepository"].text
    sandboxProject = target["sandbox"]["projectId"].text
    await readBoards(sandboxProject)
    sandboxBoard = target["sandbox"]["boardId"].text
    phase = .loaded(held)
  }

  private func readBoards(_ projectID: String) async {
    guard !projectID.isEmpty else {
      boards = []
      sandboxBoard = ""
      return
    }
    let read = await writer.read("/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards")
    guard sandboxProject == projectID, let read else { return }
    boards = read.items
    if !boards.contains(where: { $0.id == sandboxBoard }) { sandboxBoard = "" }
  }
}

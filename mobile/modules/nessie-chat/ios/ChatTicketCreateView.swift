import NessieUI
import SwiftUI

/// Native `Create ticket` (`/compose/ticket`), replacing `<CreateTicketDialog>` on iPhone and iPad: the
/// project and board it goes to, then the same fields a board's new ticket has.
@MainActor struct ChatTicketCreateView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let cancel: () -> Void
  let open: (String) -> Void

  /// The projects a ticket may be made in; nil until read.
  @State private var projects: [ChatValue]?
  /// The chosen project's boards a ticket may be made on; nil until read.
  @State private var boards: [ChatValue]?
  @State private var projectsFailed = false
  @State private var boardsFailed = false
  @State private var boardRead = 0
  @State private var projectID = ""
  @State private var boardID = ""
  @State private var store: TicketStore?

  @State private var title = ""
  @State private var purpose = ""
  @State private var detail = ""
  @State private var images: [ChatTicketImage] = []
  @State private var loadingImage = false
  /// The fields' choices, kept over a change of destination and in the draft.
  @State private var choices: ChatValue = .null
  @State private var ready = false
  @State private var restored = false
  @State private var busy = false
  @State private var problem: String?

  private var destinationStorageKey: String {
    let scope = api.drafts.scope
    return "nessie.ticket.dest." + [scope.endpoint.absoluteString, scope.organization, api.teamID, api.userID]
      .joined(separator: "|")
  }

  private var draftFile: TicketDraftFile { TicketDraftFile(api: api, destination: "global") }

  private var draft: TicketNewDraft {
    TicketNewDraft(title: title, purpose: purpose, detail: detail, choices: TicketNewDraft.encoded(choices))
  }

  private var canCreate: Bool {
    !busy && !loadingImage && ready && !projectsFailed && !boardsFailed
      && store?.projectID == projectID && store?.boardID == boardID
      && !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  var body: some View {
    NessieSheetScaffold(
      L("New ticket"),
      confirm: NessieSheetAction(L("Create"), disabled: !canCreate, isLoading: busy) { create() },
      onClose: { if !busy { cancel() } }
    ) {
      if projectsFailed {
        NessieErrorState(projectsText("directory.error")) { Task { await loadProjects() } }
      } else if let projects {
        if projects.isEmpty {
          NessieNotice(projectsText("taskDialog.noWritableDestination"), tone: .warning).nessiePageMargin()
        } else {
          fields(projects)
        }
      } else {
        NessieSpinner()
      }
    }
    .nessieAppearance(palette)
    .presentationBackground { palette.groupedSurface }
    .interactiveDismissDisabled(busy || !images.isEmpty)
    .task {
      restore()
      await loadProjects()
    }
    .task(id: "\(projectID)/\(boardRead)") { await loadBoards() }
    .task(id: projectID + "/" + boardID) { await makeStore() }
    .onChange(of: draft) { _, next in
      if restored { draftFile.write(next) }
    }
    .onDisappear {
      for image in images { discardUpload(image.uploadID) }
    }
  }

  @ViewBuilder private func fields(_ projects: [ChatValue]) -> some View {
    if let problem { NessieNotice(problem, tone: .danger).nessiePageMargin() }
    NessieFormField(projectsText("taskDialog.project"), isRequired: true) {
      NessieSelect(
        projectsText("taskDialog.project"), selection: projectBinding,
        options: projects.map { NessieOption($0.id, $0["name"].text) })
    }
    .disabled(busy)
    .nessiePageMargin()
    if boardsFailed {
      NessieErrorState(projectsText("taskDialog.boardsLoadError"), layout: .inline) {
        boardsFailed = false
        boardRead += 1
      }
      .nessiePageMargin()
    } else if let boards, boards.count > 1 {
      NessieFormField(projectsText("taskDialog.board"), isRequired: true) {
        NessieSelect(
          projectsText("taskDialog.board"), selection: boardBinding,
          options: boards.map {
            NessieOption($0.id, [$0["iconEmoji"].text, projectsBoardName($0)].filter { !$0.isEmpty }
              .joined(separator: " "))
          })
      }
      .disabled(busy)
      .nessiePageMargin()
    }
    NessieFormField(ticketsText("taskDialog.title"), isRequired: true) {
      NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $title)
        .accessibilityIdentifier("nessie.native.ticket.title")
    }
    .nessiePageMargin()
    NessieFormField(projectsText("taskDialog.excerpt")) {
      NessieTextArea(projectsText("taskDialog.excerptPlaceholder"), text: $purpose, minLines: 2)
    }
    .nessiePageMargin()
    if let store {
      NewTicketChoices(store: store, changed: { choices = stamped($0) }, ready: { ready = $0 })
        .id(ObjectIdentifier(store))
    } else if !boardsFailed, boards?.isEmpty != true {
      NessieSpinner()
    }
    NessieFormField(L("Description")) {
      ChatTicketDescription(
        detail: $detail, images: $images, loading: $loadingImage,
        report: { problem = $0 }, discard: discardUpload)
    }
    .nessiePageMargin()
  }

  private var projectBinding: Binding<String?> {
    Binding(
      get: { projectID.isEmpty ? nil : projectID },
      set: { next in
        guard let next, next != projectID else { return }
        store = nil
        boards = nil
        boardsFailed = false
        boardID = ""
        ready = false
        projectID = next
        remember(project: next, board: "")
      })
  }

  private var boardBinding: Binding<String?> {
    Binding(
      get: { boardID.isEmpty ? nil : boardID },
      set: { next in
        guard let next, next != boardID else { return }
        store = nil
        ready = false
        boardID = next
        remember(project: projectID, board: next)
      })
  }

  private var remembered: [String: String] {
    UserDefaults.standard.dictionary(forKey: destinationStorageKey) as? [String: String] ?? [:]
  }

  private func remember(project: String, board: String) {
    UserDefaults.standard.set(["projectId": project, "boardId": board], forKey: destinationStorageKey)
  }

  private func restore() {
    guard !restored else { return }
    if let kept = draftFile.read() {
      title = kept.title
      purpose = kept.purpose
      detail = kept.detail
      choices = kept.choiceValue ?? .null
    }
    restored = true
  }

  /// Only active projects the person may write to are offered, as on the web (`writableTicketProjects`).
  private func loadProjects() async {
    projectsFailed = false
    do {
      let all = try await api.get("/api/v1/tasks/projects", forceNetwork: true).items
      let writable = all.filter { $0["viewerCanWrite"] != .flag(false) && $0["archivedAt"].text.isEmpty }
      projects = writable
      if !writable.contains(where: { $0.id == projectID }) {
        let kept = remembered["projectId"] ?? ""
        projectID = writable.contains(where: { $0.id == kept }) ? kept : writable.first?.id ?? ""
      }
    } catch {
      guard !(error is CancellationError) else { return }
      projectsFailed = true
    }
  }

  /// The remembered board while it is live, else the project's default board (`resolveTicketBoardId`).
  private func loadBoards() async {
    guard !projectID.isEmpty else { return }
    let requested = projectID
    boardsFailed = false
    do {
      let path = "/api/v1/tasks/projects/" + ClientsLink.segment(requested) + "/boards"
      let all = try await api.get(path, forceNetwork: true).items
      guard !Task.isCancelled, requested == projectID else { return }
      let live = all.filter { $0["managedSourceId"] == .null }
      boards = live
      let kept = remembered["projectId"] == projectID ? remembered["boardId"] ?? "" : ""
      boardID = live.first { $0.id == kept }?.id ?? live.first { $0["isDefault"].yes }?.id
        ?? live.first?.id ?? ""
    } catch {
      guard !Task.isCancelled, requested == projectID, !(error is CancellationError) else { return }
      boardsFailed = true
    }
  }

  private func makeStore() async {
    guard let board = boards?.first(where: { $0.id == boardID }), store?.boardID != boardID else { return }
    ready = false
    let next = TicketStore(api: api, projectID: projectID, board: board, taskID: nil, canWrite: true)
    next.draft = carried()
    store = next
  }

  /// The choices that still mean something at this destination: another project has other fields, and
  /// another board other labels, types and epics.
  private func carried() -> ChatValue {
    guard case .object(var fields) = choices else { return .object(["priority": .string("medium")]) }
    let sameProject = fields["projectId"]?.text == projectID
    if !sameProject { fields["fieldValues"] = nil }
    if !sameProject || fields["boardId"]?.text != boardID {
      for key in ["labelIds", "typeId", "parentTaskId", "parent", "iterationId", "columnId"] { fields[key] = nil }
    }
    if fields["priority"] == nil { fields["priority"] = .string("medium") }
    return .object(fields)
  }

  private func stamped(_ value: ChatValue) -> ChatValue {
    guard case .object(var fields) = value else { return value }
    fields["projectId"] = .string(projectID)
    fields["boardId"] = .string(boardID)
    return .object(fields)
  }

  private func create() {
    guard canCreate, let store else { return }
    busy = true
    problem = nil
    let project = projectID
    Task {
      defer { busy = false }
      do {
        for index in images.indices where images[index].uploadID == nil {
          let image = images[index]
          images[index].uploadID = try await api.upload(image.data, name: image.filename, mime: image.mime).id
        }
      } catch {
        problem = chatFormError(error, "Could not read the selected file.")
        return
      }
      store.setDraft("purpose", .string(purpose.trimmingCharacters(in: .whitespacesAndNewlines)))
      store.setDraft("attachmentIds", .array(images.compactMap(\.uploadID).map { .string($0) }))
      let description = ([detail.trimmingCharacters(in: .whitespacesAndNewlines)] + images.compactMap(\.markdown))
        .filter { !$0.isEmpty }.joined(separator: "\n\n")
      guard let created = await store.saveText(title: title, detail: description, points: nil) else {
        problem = store.refusal ?? projectsText("common.forms.actionFailed")
        return
      }
      restored = false
      draftFile.clear()
      images.removeAll()
      remember(project: project, board: store.boardID)
      open("/projects/" + project + "/board" + (created.isEmpty ? "" : "?task=" + created))
    }
  }

  private func discardUpload(_ id: String?) {
    guard let id else { return }
    Task { _ = try? await api.get("/api/attachments/" + id, "DELETE") }
  }
}

/// How urgent it is, then everything the board's own new ticket offers: type, epic, assignee, deadline,
/// labels and the project's custom fields.
private struct NewTicketChoices: View {
  @ObservedObject var store: TicketStore
  let changed: (ChatValue) -> Void
  let ready: (Bool) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if store.loaded {
        NessieFormField(projectsText("taskDialog.priority.label")) {
          NessieSegmentedControl(
            projectsText("taskDialog.priority.label"),
            selection: Binding<String>(
              get: { store.held["priority"].text.isEmpty ? "medium" : store.held["priority"].text },
              set: { priority in Task { await store.setPriority(priority) } }),
            options: ["low", "medium", "high", "urgent"].map { NessieOption($0, projectsPriorityLabel($0)) })
        }
        .nessiePageMargin()
        TicketChoiceFields(store: store)
        TicketLabelField(store: store)
        TicketCustomFields(store: store)
      } else {
        NessieSpinner()
      }
    }
    .task {
      if !store.loaded { await store.load() }
      ready(store.loaded)
    }
    .onChange(of: store.draft) { _, next in changed(next) }
  }
}

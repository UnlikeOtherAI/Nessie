import NessieUI
import OSLog
import SwiftUI

/// `/projects/shared-boards/:shareId` — a board another team shared: its tickets by column, opened, edited
/// with a version check and commented on as far as the share allows.
struct ProjectSharedBoardPage: View {
  let api: ChatAPI
  let shareID: String
  let initialTask: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var sourceTeam: ChatValue = .null
  @State private var people: [ChatValue] = []
  @State private var opened: IdentifiableID?
  @State private var adopted = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  /// The sheet's identity while a ticket that does not exist yet is being written.
  private static let newTicket = "new"

  private var path: String { "/api/v1/tasks/shared-boards/" + ClientsLink.segment(shareID) }
  private var board: ChatValue? {
    if case .loaded(let board) = loader.phase { return board }
    return nil
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(loader.phase, skeleton: .list, retry: { revision += 1 }, content: { board in
        NessiePageHeader(projectsBoardName(board), subtitle: projectsShareAccessLabel(board["access"].text)) {
          ProjectSharedTeamAvatars(teams: sourceTeam == .null ? [] : [sourceTeam], direction: .from)
        }
        columns(board)
        if board["truncated"].yes {
          NessieNotice(projectsText("boardView.truncated"), tone: .info).nessiePageMargin()
        }
      })
    }
    .nessieFloating {
      if let board, board["canCreate"].yes {
        NessieFAB(.plus, label: projectsText("boardView.newTask")) { opened = IdentifiableID(id: Self.newTicket) }
      }
    }
    .navigationTitle(projectsText("boardSharing.received"))
    .nessieSheet(
      title, isPresented: Binding(get: { sheetShown }, set: { if !$0 { opened = nil } }), size: .large
    ) {
      if let board, let opened {
        SharedTicketEditor(
          api: api, path: path, board: board, ticket: task(opened.id), people: people,
          changed: { revision += 1 },
          saved: {
            self.opened = nil
            toast = NessieToast(projectsText("boardSettings.saved"))
            revision += 1
          })
          .id(opened.id)
      }
    }
    .nessieToast($toast)
    .task(id: revision) { await watch() }
  }

  private var sheetShown: Bool {
    guard let opened, let board else { return false }
    return opened.id == Self.newTicket ? board["canCreate"].yes : task(opened.id) != nil
  }

  private var title: String {
    guard let opened, let held = task(opened.id) else { return projectsText("boardView.newTask") }
    return held["title"].text
  }

  private func task(_ id: String) -> ChatValue? { board?["tasks"].items.first { $0.id == id } }

  @ViewBuilder private func columns(_ board: ChatValue) -> some View {
    let tasks = board["tasks"].items
    if tasks.isEmpty {
      NessieEmptyState(projectsText("board.noCardsForAssignee"), icon: .columns)
    }
    ForEach(board["columns"].items.sorted { $0["position"].count < $1["position"].count }, id: \.id) { column in
      let held = tasks.filter { $0["columnId"].text == column.id }
      if !held.isEmpty {
        NessieSection(projectsColumnName(column)) {
          ForEach(held, id: \.id) { task in
            row(task)
          }
        }
      }
    }
  }

  private func row(_ task: ChatValue) -> some View {
    let priority = task["priority"].text
    let mark = NessieRowAccessory.pill(
      projectsText("taskDialog.priority." + priority), tone: projectsStatusTone(priority))
    return NessieListRow(
      projectsTicketTitle(task), subtitle: task["key"].text, leading: projectsTicketMark(task["type"]), accessory: mark
    ) { opened = IdentifiableID(id: task.id) }
  }

  /// Reads, and reads again every quarter of a minute: the source team works on this board meanwhile.
  @MainActor private func watch() async {
    while !Task.isCancelled {
      await reload()
      do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
    }
  }

  @MainActor private func reload() async {
    await loader.load(api: api, path: path, errorKey: "boardSharing.unavailable")
    if !adopted, let board {
      adopted = true
      if board["tasks"].items.contains(where: { $0.id == initialTask }) {
        opened = IdentifiableID(id: initialTask)
      }
    }
    do {
      async let shares = api.get("/api/v1/tasks/shared-boards")
      async let assignees = api.get("/api/v1/tasks/assignees")
      let row = try await shares.items.first { $0.id == shareID }
      let members = try await assignees.items
      guard !Task.isCancelled, api.isActive else { return }
      sourceTeam = row?["sourceTeam"] ?? .null
      people = members
    } catch {
      // The team's picture and comment authors' names are extras; the board itself has already answered.
      ProjectWriter.log.notice("Shared board extras were not read: \(error.localizedDescription, privacy: .public)")
    }
  }
}

/// One ticket of a received board, or a new one. What may be typed is what the server said may be.
private struct SharedTicketEditor: View {
  let api: ChatAPI
  let path: String
  let board: ChatValue
  let ticket: ChatValue?
  let changed: () -> Void
  let saved: () -> Void
  let people: [ChatValue]
  /// The version the person started from: a change made meanwhile refuses the save.
  private let version: String

  @State private var title: String
  @State private var detail: String
  @State private var column: String
  @State private var priority: String
  @State private var saving = false
  @State private var failed = false

  init(
    api: ChatAPI, path: String, board: ChatValue, ticket: ChatValue?, people: [ChatValue],
    changed: @escaping () -> Void, saved: @escaping () -> Void
  ) {
    self.api = api
    self.path = path
    self.board = board
    self.ticket = ticket
    self.people = people
    self.changed = changed
    self.saved = saved
    version = ticket?["updatedAt"].text ?? ""
    _title = State(initialValue: ticket?["title"].text ?? "")
    _detail = State(initialValue: ticket?["detail"].text ?? "")
    let first = board["columns"].items.first?.id ?? ""
    _column = State(initialValue: ticket?["columnId"].text ?? first)
    _priority = State(initialValue: ticket?["priority"].text ?? "medium")
  }

  private var editable: Bool { ticket.map { $0["viewerCanEdit"].yes } ?? board["canCreate"].yes }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if editable { form } else { facts }
      if failed { NessieNotice(projectsText("boardSharing.conflict"), tone: .danger).nessiePageMargin() }
      if editable {
        NessieButton(ticketsText("comments.save"), variant: .primary, fullWidth: true, isLoading: saving) {
          Task { await save() }
        }
        .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || column.isEmpty)
        .nessiePageMargin()
      }
      if let ticket {
        SharedTicketComments(
          api: api, path: path + "/tickets/" + ClientsLink.segment(ticket.id) + "/comments", people: people,
          canComment: board["access"].text != "read" && ticket["archivedAt"].text.isEmpty)
      }
    }
  }

  @ViewBuilder private var form: some View {
    NessieFormField(projectsText("taskDialog.title"), isRequired: true) {
      NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $title)
    }
    .nessiePageMargin()
    purpose
    NessieFormField(projectsText("editDialog.description")) {
      NessieTextArea(projectsText("taskDescription.placeholder"), text: $detail)
    }
    .nessiePageMargin()
    NessieFormField(projectsText("taskFields.column")) {
      NessieSelect(
        projectsText("taskFields.column"), selection: $column,
        options: board["columns"].items.map { NessieOption($0.id, projectsColumnName($0)) })
    }
    .nessiePageMargin()
    NessieFormField(projectsText("taskDialog.priority.label")) {
      NessieSelect(
        projectsText("taskDialog.priority.label"), selection: $priority,
        options: ["low", "medium", "high", "urgent"].map {
          NessieOption($0, projectsText("taskDialog.priority." + $0))
        })
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var facts: some View {
    purpose
    if let ticket {
      if !ticket["detail"].text.isEmpty {
        TicketMarkdown(api: api, markdown: ticket["detail"].text).nessiePageMargin()
      }
      NessieSection {
        let held = board["columns"].items.first { $0.id == ticket["columnId"].text }
        NessieListRow(
          projectsText("taskFields.column"), accessory: .value(held.map(projectsColumnName) ?? ""))
        NessieListRow(
          projectsText("taskDialog.priority.label"),
          accessory: .value(projectsText("taskDialog.priority." + ticket["priority"].text)))
      }
    }
  }

  @ViewBuilder private var purpose: some View {
    if let text = ticket?["purpose"].text, !text.isEmpty {
      Text(text).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
  }

  @MainActor private func save() async {
    guard !saving else { return }
    saving = true
    defer { saving = false }
    failed = false
    var body: [String: Any] = [
      "title": title.trimmingCharacters(in: .whitespacesAndNewlines), "detail": detail, "priority": priority,
      "columnId": column
    ]
    if let ticket { body["ticket"] = ["id": ticket.id, "updatedAt": version] }
    do {
      _ = try await api.get(path, "POST", body)
      saved()
    } catch {
      ProjectWriter.log.notice("A shared ticket was not saved: \(error.localizedDescription, privacy: .public)")
      failed = true
      changed()
    }
  }
}

/// The discussion on a received ticket: plain comments, without files, edits or other people's names.
private struct SharedTicketComments: View {
  let api: ChatAPI
  let path: String
  let people: [ChatValue]
  let canComment: Bool

  @State private var comments: [ChatValue] = []
  @State private var next = ""
  @State private var failed = false
  @State private var postFailed = false
  @State private var draft = ""
  @State private var posting = false
  @State private var paging: NessiePagingState = .finished

  var body: some View {
    NessieSection(projectsText("comments.title")) {
      if failed, comments.isEmpty {
        NessieErrorState(ticketsText("comments.loadError"), layout: .inline) { Task { await read() } }
      } else {
        if comments.isEmpty { NessieListRow(projectsText("comments.empty"), leading: .icon(.message)) }
        ForEach(comments, id: \.id) { comment in row(comment) }
        if !next.isEmpty {
          NessieLoadMore(paging, title: ticketsText("comments.showMore")) { Task { await more() } }
        }
      }
      if !canComment { NessieListRow(ticketsText("comments.readOnly"), leading: .icon(.lock)) }
    }
    .task { await read() }
    if canComment {
      NessieFormField(
        projectsText("comments.title"), error: postFailed ? projectsText("comments.postError") : nil
      ) {
        NessieTextArea(projectsText("comments.writePlaceholder"), text: $draft, minLines: 2, maxLines: 8)
      }
      .nessiePageMargin()
      NessieButton(ticketsText("comments.post"), isLoading: posting) { Task { await post() } }
        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        .nessiePageMargin()
    }
  }

  private func row(_ comment: ChatValue) -> some View {
    let author = comment["author"]["userId"].text
    let name = people.first { !author.isEmpty && $0.id == author }?.label ?? projectsText("comments.person")
    return HStack(alignment: .top, spacing: NessieSpace.s12) {
      NessieAvatar(name: name, size: .sm)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
          Text(name).nessieText(.labelStrong, .ink)
          Text(DevTime.relative(comment["createdAt"].text)).nessieText(.caption, .inkSubtle)
        }
        TicketMarkdown(api: api, markdown: comment["body"].text)
      }
      Spacer(minLength: NessieSpace.s0)
    }
    .padding(NessieSpace.s16)
  }

  @MainActor private func read() async {
    do {
      let page = try await api.get(path + "?limit=50")
      guard !Task.isCancelled, api.isActive else { return }
      comments = page["comments"].items
      next = page["nextCursor"].text
      paging = next.isEmpty ? .finished : .more
      failed = false
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("Comments were not read: \(error.localizedDescription, privacy: .public)")
      failed = true
    }
  }

  @MainActor private func more() async {
    paging = .loading
    do {
      let page = try await api.get(path + "?limit=50&cursor=" + ClientsLink.segment(next))
      guard !Task.isCancelled, api.isActive else { return }
      comments += page["comments"].items.filter { held in !comments.contains { $0.id == held.id } }
      next = page["nextCursor"].text
      paging = next.isEmpty ? .finished : .more
    } catch {
      ProjectWriter.log.notice("Older comments were not read: \(error.localizedDescription, privacy: .public)")
      paging = .failed(ticketsText("comments.loadError"))
    }
  }

  @MainActor private func post() async {
    guard !posting else { return }
    posting = true
    defer { posting = false }
    postFailed = false
    do {
      _ = try await api.get(path, "POST", ["body": draft.trimmingCharacters(in: .whitespacesAndNewlines)])
      draft = ""
      comments = []
      await read()
      while !next.isEmpty, !Task.isCancelled, paging == .more { await more() }
    } catch {
      ProjectWriter.log.notice("A comment was not posted: \(error.localizedDescription, privacy: .public)")
      postFailed = true
    }
  }
}

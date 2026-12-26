import NessieUI
import SwiftUI

/// `/projects/:projectId/board` — the board: its switcher, the columns with their epics, the lines and
/// list views, filters that live in the address, moves with an exact place, and the ticket sheet.
struct ProjectBoardPage: View {
  let api: ChatAPI
  let projectID: String
  /// The choices the address holds. The screen keeps its place when they change.
  let requested: TicketBoardAddress
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<BoardState> = .loading
  @State private var address = TicketBoardAddress(query: [:])
  @State private var adopted = false
  @State private var selectedColumnID = ""
  @State private var query = ""
  @State private var activeTaskID: String?
  @State private var showCreate = false
  @State private var showFilters = false
  @State private var draft = TicketBoardAddress(query: [:])
  /// The epic a new ticket is being made in, while its sheet is open.
  @State private var creatingInEpic: String?
  @State private var toast: NessieToast?
  @State private var revision = 0
  /// Set when a later read failed and the cards on screen are the last ones read.
  @State private var stale = false

  struct BoardState {
    let project: ChatValue
    let boards: [ChatValue]
    let activeBoard: ChatValue?
    let tasks: [ChatValue]
    let epics: [ChatValue]
    let truncated: Bool
    let canWrite: Bool
    let ticketWork: ChatValue
    let people: [ChatValue]
    let types: [ChatValue]
    var fields: [ChatValue] = []
    var sources: [ChatValue] = []
  }

  private struct ReadKey: Equatable {
    let revision: Int
    let board: String
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .board, navigate: navigate)
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: content)
    }
    .nessieFloating {
      if case .loaded(let state) = phase, state.canWrite, state.activeBoard != nil {
        NessieFAB(.plus, label: projectsText("boardView.newTask")) { showCreate = true }
      }
    }
    .navigationTitle(navTitle)
    .toolbar {
      if case .loaded(let state) = phase, let board = state.activeBoard {
        NessieBarItems {
          NessieIconButton(.filter, label: projectsText("boardView.configure"), variant: .plain, size: .compact) {
            draft = address
            showFilters = true
          }
          NessieIconButton(.settings, label: projectsText("boardSettings.title"), variant: .plain, size: .compact) {
            navigate(ProjectsRoute.boardSettings(projectID, board.id))
          }
          ProjectBoardMenu(
            api: api, projectID: projectID, boardID: board.id, memberCount: state.project["memberCount"].count,
            columns: board["columns"].items, sources: state.sources, canAdminister: state.canWrite,
            navigate: navigate, toast: $toast, reload: { revision += 1 }
          )
        }
      }
    }
    .nessieSheet(
      projectsText("boardView.configure"), isPresented: $showFilters,
      confirm: NessieSheetAction(projectsText("common.done")) {
        showFilters = false
        apply(draft)
      }
    ) {
      if case .loaded(let state) = phase {
        TicketBoardFilters(model: model(state), people: state.people, types: state.types, draft: $draft)
      }
    }
    // Dependencies save while the sheet is open, so the cards behind it are read again however it closes.
    .sheet(item: Binding(
      get: { activeTaskID.map(IdentifiableID.init) },
      set: { activeTaskID = $0?.id }
    ), onDismiss: {
      revision += 1
      // A ticket made inside an epic opens its own sheet once the epic's has gone.
      if creatingInEpic != nil { showCreate = true }
    }) { item in
      ProjectTicketSheet(
        api: api, projectID: projectID, board: currentBoard, taskID: item.id, canWrite: currentCanWrite,
        onOpenTicket: openTicket, onOpenRoute: leave,
        onCreateInEpic: { epic in
          creatingInEpic = epic
          activeTaskID = nil
        }
      ) {
        activeTaskID = nil
      }
    }
    .sheet(isPresented: $showCreate, onDismiss: { creatingInEpic = nil }) {
      ProjectTicketSheet(
        api: api, projectID: projectID, board: currentBoard, taskID: nil, canWrite: true,
        inEpic: creatingInEpic ?? ""
      ) {
        creatingInEpic = nil
        showCreate = false
        revision += 1
      }
    }
    .nessieToast($toast)
    .modifier(ClientsInboxLive(
      api: api, key: "board:\(projectID):\(address.board)", interval: 60,
      events: ["task.updated", "task.activity", "board.updated", "directory.updated"]
    ) { if adopted { await reload() } })
    .onChange(of: requested) { _, next in adopt(next) }
    .onChange(of: activeTaskID) { _, task in
      var next = address
      next.task = task ?? ""
      apply(next)
    }
    .task(id: ReadKey(revision: revision, board: adopted ? address.board : requested.board)) {
      if !adopted { adopt(requested) }
      await reload()
    }
  }

  /// The address as it was asked for: a link, or the screen's own last change.
  private func adopt(_ next: TicketBoardAddress) {
    adopted = true
    address = next
    if !next.task.isEmpty { activeTaskID = next.task }
  }

  private func apply(_ next: TicketBoardAddress) {
    guard next != address else { return }
    if next.board != address.board { selectedColumnID = "" }
    address = next
    navigate(next.path(projectID: projectID))
  }

  private func model(_ state: BoardState) -> TicketBoardModel {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let typeIDs = state.types.map(\.id)
    let visible = state.tasks.filter { task in
      TicketBoardModel.matches(task, address: address, userID: api.userID, typeIDs: typeIDs)
        && (term.isEmpty || [task["title"].text, task["key"].text, task["detail"].text,
                             task["externalLink"]["externalKey"].text]
          .contains { $0.localizedCaseInsensitiveContains(term) })
    }
    return TicketBoardModel(
      columns: state.activeBoard?["columns"].items ?? [], tasks: state.tasks, epics: state.epics, visible: visible)
  }

  @ViewBuilder private func content(_ state: BoardState) -> some View {
    if state.boards.count > 1 {
      NessieChipStrip {
        ForEach(state.boards, id: \.id) { board in
          NessieChip(projectsBoardName(board), isSelected: board.id == state.activeBoard?.id) {
            var next = address
            next.board = board.id
            next.type = "all"
            apply(next)
          }
        }
      }
    }
    NessieSearchField(text: $query, placeholder: projectsText("search.title"))
      .nessiePageMargin()
    if stale {
      NessieErrorState(projectsText("board.refreshWarning"), layout: .inline) { revision += 1 }
    }
    if !state.project["archivedAt"].text.isEmpty {
      NessieNotice(projectsText("shell.projects.archiveNotice"), tone: .info).nessiePageMargin()
    }
    if state.truncated {
      Text(projectsText("boardView.truncated")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    if let board = state.activeBoard, !board["columns"].items.isEmpty {
      if filteredOut(state) { filteredEmpty } else { columns(state, board: board) }
    } else {
      NessieEmptyState(
        projectsText("board.noColumns"), message: projectsText("board.noColumnsDescription"), icon: .columns
      ) {
        if state.canWrite, let board = state.activeBoard {
          NessieButton(projectsText("board.addColumns"), variant: .primary) {
            navigate(ProjectsRoute.boardSettings(projectID, board.id, tab: "columns"))
          }
        }
      }
    }
  }

  /// The board has cards and the chosen person or type leaves none of them: this view is empty.
  private func filteredOut(_ state: BoardState) -> Bool {
    (address.assignee != "all" || address.type != "all")
      && !state.tasks.isEmpty && model(state).visible.isEmpty
  }

  private var filteredEmpty: some View {
    NessieEmptyState(
      projectsText(address.type != "all" ? "boardTypeFilter.noCards" : "board.noCardsForAssignee"),
      message: projectsText("board.filteredEmptyDescription"), icon: .filter
    ) {
      if address.assignee != "all" {
        NessieButton(projectsText("board.showAllAssignees")) {
          var next = address
          next.assignee = "all"
          apply(next)
        }
      }
      if address.type != "all" {
        NessieButton(projectsText("boardTypeFilter.showAll")) {
          var next = address
          next.type = "all"
          apply(next)
        }
      }
    }
  }

  @ViewBuilder private func columns(_ state: BoardState, board: ChatValue) -> some View {
    let model = model(state)
    let rows = TicketBoardRows(
      model: model, ticketWork: state.ticketWork, canWrite: state.canWrite,
      managedSourceID: board["managedSourceId"].text, fields: state.fields, people: state.people,
      filtered: address.assignee != "all" || address.type != "all", compact: address.view == "lines",
      open: { activeTaskID = $0 }, move: { change in Task { await move(change) } },
      addToEpic: { epic in
        creatingInEpic = epic
        showCreate = true
      })
    if address.view == "list" {
      TicketBoardList(rows: rows, showArchived: address.archived)
    } else {
      NessieChipStrip {
        NessieChip(
          projectsText("linearBoards.all"), isSelected: selectedColumnID.isEmpty,
          count: model.visible.filter { !TicketBoardModel.isArchived($0) }.count
        ) { selectedColumnID = "" }
        ForEach(model.columns, id: \.id) { column in
          let count = model.items(in: column.id).flatMap(\.taskIDs).count
          NessieChip(projectsColumnName(column), isSelected: selectedColumnID == column.id, count: count) {
            selectedColumnID = column.id
          }
        }
      }
      let shown = selectedColumnID.isEmpty ? model.columns : model.columns.filter { $0.id == selectedColumnID }
      ForEach(shown, id: \.id) { column in
        NessieSectionHeader(projectsColumnName(column), count: model.items(in: column.id).flatMap(\.taskIDs).count)
        let starts = state.ticketWork["pickups"].items.filter { $0["columnId"].text == column.id }
        if state.canWrite, !starts.isEmpty { TicketColumnStarts(pickups: starts) }
        rows.column(column.id)
      }
      if address.archived, selectedColumnID.isEmpty {
        NessieSectionHeader(projectsText("boardView.archivedColumn"), count: model.archived.count)
        NessieSection {
          if model.archived.isEmpty {
            NessieListRow(projectsText("board.noCancelledOrFailedWork"), leading: .icon(.inbox))
          }
          ForEach(model.archived, id: \.id) { task in rows.row(task) { EmptyView() } }
        }
      }
    }
  }

  /// Another ticket of this project takes the sheet's place; one of another project opens on its own board.
  private func openTicket(_ id: String, in project: String) {
    if project.isEmpty || project == projectID {
      activeTaskID = id
    } else {
      leave(ProjectsRoute.project(project, tab: "board") + "?task=" + ClientsLink.segment(id))
    }
  }

  /// A page opened from a ticket. The board's address lets go of the ticket before it, while the board is in front.
  private func leave(_ path: String) {
    activeTaskID = nil
    var next = address
    next.task = ""
    apply(next)
    navigate(path)
  }

  private var currentBoard: ChatValue? {
    if case .loaded(let state) = phase { return state.activeBoard }
    return nil
  }

  private var currentCanWrite: Bool {
    if case .loaded(let state) = phase { return state.canWrite }
    return false
  }

  private var navTitle: String {
    if case .loaded(let state) = phase {
      if let board = state.activeBoard { return projectsBoardName(board) }
      if !state.project["name"].text.isEmpty { return state.project["name"].text }
    }
    return projectsText("navigation.tileLabels.board")
  }

  /// A move shows where the server put the ticket, and a refusal says so and reads the board again.
  private func move(_ change: TicketBoardMove) async {
    do {
      _ = try await api.get(change.path, "POST", change.body)
      toast = NessieToast(projectsText("boardSettings.saved"))
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
    revision += 1
  }

  @MainActor private func reload() async {
    var held = false
    if case .loaded = phase { held = true }
    if !held, let seeded = cachedBoard() {
      phase = .loaded(seeded)
      held = true
    } else if !held {
      phase = .loading
    }
    do {
      let state = try await read()
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(state)
      stale = false
      await projectsClearAttention(api: api, projectID: projectID, kind: .assignedWork)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      let status = (error as? ChatFailure)?.status ?? 0
      if !held || [403, 404, 410].contains(status) {
        phase = .failed(projectsText("board.tasksError"))
      } else {
        stale = true
      }
    }
  }

  /// The board as this device last read it, shown while the server is asked again.
  private func cachedBoard() -> BoardState? {
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID)
    guard let entry = api.cachedGet(path), let boards = api.cachedGet(path + "/boards")?.items,
      let board = chosen(boards),
      let cards = api.cachedGet(path + "/boards/" + ClientsLink.segment(board.id) + "/tasks")
    else { return nil }
    let people = api.cachedGet("/api/v1/tasks/assignees")?.items ?? []
    var kept = state(entry: entry, boards: boards, cards: cards, people: people)
    kept.fields = api.cachedGet(path + "/fields")?.items ?? []
    return kept
  }

  private func chosen(_ boards: [ChatValue]) -> ChatValue? {
    boards.first { $0.id == address.board } ?? boards.first { $0["isDefault"].yes } ?? boards.first
  }

  private func read() async throws -> BoardState {
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID)
    async let entryRead = api.get(path, forceNetwork: true)
    async let boardsRead = api.get(path + "/boards", forceNetwork: true)
    async let peopleRead = api.get("/api/v1/tasks/assignees", forceNetwork: true)
    let entry = try await entryRead
    // What this person could read before and no longer may leaves the device.
    if entry["access"].text == "limited" { ChatReadCache.shared.evictSubtree(scope: api.cacheScope, path: path) }
    let boards = try await boardsRead.items
    let people = try await peopleRead.items
    guard let board = chosen(boards) else {
      return state(entry: entry, boards: boards, cards: .null, people: people)
    }
    let boardPath = path + "/boards/" + ClientsLink.segment(board.id)
    let cards = try await api.get(boardPath + "/tasks", forceNetwork: true)
    let work = await TicketColumnStarts.read(api, projectID: projectID, boardID: board.id)
    let types = canWrite(entry) ? try await api.get(boardPath + "/types", forceNetwork: true)["types"].items : []
    let sources = await projectsBoardSources(api: api, projectID: projectID, boardID: board.id)
    var read = state(entry: entry, boards: boards, cards: cards, people: people, work: work, types: types)
    read.sources = sources
    // A board without its fields still shows its tickets.
    read.fields = (try? await api.get(path + "/fields", forceNetwork: true))?.items ?? []
    return read
  }

  private func canWrite(_ entry: ChatValue) -> Bool {
    let project = entry["project"] != .null ? entry["project"] : entry
    return project["archivedAt"].text.isEmpty
      && (project["viewerCanWrite"].yes || entry["access"].text == "full")
  }

  private func state(
    entry: ChatValue, boards: [ChatValue], cards: ChatValue, people: [ChatValue],
    work: ChatValue = .null, types: [ChatValue] = []
  ) -> BoardState {
    let tasks = cards["tasks"].items
    var named = types
    if named.isEmpty {
      // A reader who cannot change the board filters by the types its cards wear.
      var seen: Set<String> = []
      named = tasks.map { $0["type"] }.filter { $0 != .null && seen.insert($0.id).inserted }
    }
    return BoardState(
      project: entry["project"] != .null ? entry["project"] : entry, boards: boards, activeBoard: chosen(boards),
      tasks: tasks, epics: cards["epics"].items, truncated: cards["truncated"].yes, canWrite: canWrite(entry),
      ticketWork: work, people: people, types: named)
  }
}

struct IdentifiableID: Identifiable {
  let id: String
}

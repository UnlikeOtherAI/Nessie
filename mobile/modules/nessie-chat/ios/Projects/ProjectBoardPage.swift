import NessieUI
import SwiftUI

/// `/projects/:projectId/board` — Native board experience: board switcher, column strip, search,
/// ticket list grouped by column or filtered to one column, quick move, and native Ticket Detail / Create sheets.
struct ProjectBoardPage: View {
  let api: ChatAPI
  let projectID: String
  let initialBoardID: String?
  let initialTaskID: String?
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<BoardState> = .loading
  @State private var selectedBoardID = ""
  @State private var selectedColumnID = ""
  @State private var query = ""
  @State private var activeTaskID: String?
  @State private var openedInitialTask = false
  @State private var showCreate = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct BoardState {
    let project: ChatValue
    let boards: [ChatValue]
    let activeBoard: ChatValue?
    let tasks: [ChatValue]
    let canWrite: Bool
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .board, navigate: navigate)
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { state in
        if state.boards.count > 1 {
          NessieChipStrip {
            ForEach(state.boards, id: \.id) { board in
              NessieChip(projectsBoardName(board), isSelected: board.id == state.activeBoard?.id) {
                selectedBoardID = board.id
                selectedColumnID = ""
                revision += 1
              }
            }
          }
        }

        NessieSearchField(text: $query, placeholder: projectsText("search.title"))
          .nessiePageMargin()

        if let board = state.activeBoard {
          let columns = board["columns"].items
          if columns.isEmpty {
            NessieEmptyState(projectsText("board.noColumns"), message: projectsText("board.noColumnsDescription"),
                             icon: .columns)
          } else {
            NessieChipStrip {
              NessieChip(projectsText("linearBoards.all"), isSelected: selectedColumnID.isEmpty,
                         count: filtered(state.tasks).count) { selectedColumnID = "" }
              ForEach(columns, id: \.id) { col in
                let count = tasks(in: col.id, from: state.tasks).count
                NessieChip(projectsColumnName(col), isSelected: selectedColumnID == col.id, count: count) {
                  selectedColumnID = col.id
                }
              }
            }

            let visibleColumns = selectedColumnID.isEmpty ? columns : columns.filter { $0.id == selectedColumnID }
            ForEach(visibleColumns, id: \.id) { col in
              let colTasks = tasks(in: col.id, from: state.tasks)
              NessieSectionHeader(projectsColumnName(col), count: colTasks.count)
              if colTasks.isEmpty {
                NessieSection {
                  NessieListRow(projectsText("board.noCardsForAssignee"), leading: .icon(.inbox))
                }
              } else {
                NessieSection {
                  ForEach(colTasks, id: \.id) { task in
                    taskRow(task, columns: columns, canWrite: state.canWrite)
                  }
                }
              }
            }
          }
        } else {
          NessieEmptyState(projectsText("board.noColumns"), icon: .columns)
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      if case .loaded(let state) = phase, state.canWrite, state.activeBoard != nil {
        NessieFAB(.plus, label: projectsText("boardView.newTask")) { showCreate = true }
          .padding(NessieSpace.s16)
      }
    }
    .navigationTitle(navTitle)
    .toolbar {
      if case .loaded(let state) = phase, let board = state.activeBoard {
        ToolbarItem(placement: .topBarTrailing) {
          NessieIconButton(.settings, label: projectsText("boardSettings.title"), variant: .plain, size: .compact) {
            navigate(ProjectsRoute.boardSettings(projectID, board.id))
          }
        }
      }
    }
    // Dependencies save while the sheet is open, so the cards behind it are read again however it closes.
    .sheet(item: Binding(
      get: { activeTaskID.map(IdentifiableID.init) },
      set: { activeTaskID = $0?.id }
    ), onDismiss: { revision += 1 }) { item in
      ProjectTicketSheet(
        api: api, projectID: projectID, board: currentBoard, taskID: item.id, canWrite: currentCanWrite,
        onOpenTicket: openTicket
      ) {
        activeTaskID = nil
      }
    }
    .sheet(isPresented: $showCreate) {
      ProjectTicketSheet(
        api: api, projectID: projectID, board: currentBoard, taskID: nil, canWrite: true
      ) {
        showCreate = false
        revision += 1
      }
    }
    .nessieToast($toast)
    .modifier(ClientsInboxLive(
      api: api, key: "board:\(projectID):\(selectedBoardID)", interval: 60,
      events: ["task.updated", "task.activity", "board.updated", "directory.updated"]
    ) { await reload() })
    .task(id: revision) {
      if selectedBoardID.isEmpty, let initial = initialBoardID, !initial.isEmpty { selectedBoardID = initial }
      if !openedInitialTask, let task = initialTaskID, !task.isEmpty { activeTaskID = task }
      openedInitialTask = true
      await reload()
    }
  }

  /// Another ticket of this project takes the sheet's place; one of another project opens on its own board.
  private func openTicket(_ id: String, in project: String) {
    if project.isEmpty || project == projectID {
      activeTaskID = id
    } else {
      activeTaskID = nil
      navigate(ProjectsRoute.project(project, tab: "board") + "?task=" + ClientsLink.segment(id))
    }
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

  private func filtered(_ tasks: [ChatValue]) -> [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return tasks }
    return tasks.filter {
      $0["title"].text.localizedCaseInsensitiveContains(term)
        || $0["key"].text.localizedCaseInsensitiveContains(term)
        || $0["detail"].text.localizedCaseInsensitiveContains(term)
    }
  }

  private func tasks(in columnID: String, from tasks: [ChatValue]) -> [ChatValue] {
    filtered(tasks).filter { task in
      let col = task["boardPlacement"]["columnId"].text
      let fallback = task["columnId"].text
      return (col.isEmpty ? fallback : col) == columnID
    }
  }

  private func taskRow(_ task: ChatValue, columns: [ChatValue], canWrite: Bool) -> some View {
    let priority = task["priority"].text
    let assignee = task["assigneeName"].text.isEmpty ? task["assignee"]["displayName"].text : task["assigneeName"].text
    let subtitle = projectsDetails(
      task["key"].text, assignee, projectsTypeName(task["type"]), projectsWaitingFor(task))
    return NessieListRow(
      projectsTicketTitle(task),
      subtitle: subtitle.isEmpty ? nil : subtitle,
      leading: projectsTicketMark(task["type"]),
      accessory: priority.isEmpty
        ? .chevron
        : .pill(projectsPriorityLabel(priority), tone: projectsStatusTone(priority)),
      isEmphasized: priority == "urgent" || priority == "high"
    ) { activeTaskID = task.id }
    .contextMenu {
      if canWrite {
        ForEach(columns, id: \.id) { col in
          Button(projectsColumnName(col)) {
            Task { await moveTask(task.id, to: col.id) }
          }
        }
      }
    }
  }

  private func moveTask(_ taskID: String, to columnID: String) async {
    do {
      _ = try await api.get("/api/v1/tasks/" + ClientsLink.segment(taskID) + "/move", "POST", [
        "columnId": columnID,
        "position": 0
      ])
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }

  @MainActor private func reload() async {
    let seg = ClientsLink.segment(projectID)
    var hadLoaded: Bool
    if case .loaded = phase { hadLoaded = true } else { hadLoaded = false }
    if !hadLoaded,
      let entry = api.cachedGet("/api/v1/tasks/projects/" + seg),
      let boardsVal = api.cachedGet("/api/v1/tasks/projects/" + seg + "/boards") {
      let project = entry["project"] != .null ? entry["project"] : entry
      let boards = boardsVal.items
      let chosen = boards.first { $0.id == selectedBoardID }
        ?? boards.first { $0["isDefault"].yes } ?? boards.first
      var tasks: [ChatValue] = []
      if let board = chosen {
        let path = "/api/v1/tasks/projects/" + seg + "/boards/" + ClientsLink.segment(board.id) + "/tasks"
        if let resp = api.cachedGet(path) {
          tasks = resp["tasks"].items.isEmpty ? resp.items : resp["tasks"].items
        }
      }
      let archived = !project["archivedAt"].text.isEmpty
      let canWrite = !archived && (project["viewerCanWrite"].yes || entry["access"].text == "full")
      phase = .loaded(BoardState(project: project, boards: boards, activeBoard: chosen, tasks: tasks, canWrite: canWrite))
      hadLoaded = true
    } else if !hadLoaded {
      phase = .loading
    }
    do {
      async let entryReq = api.get("/api/v1/tasks/projects/" + seg, forceNetwork: true)
      async let boardsReq = api.get("/api/v1/tasks/projects/" + seg + "/boards", forceNetwork: true)
      let entry = try await entryReq
      let project = entry["project"] != .null ? entry["project"] : entry
      if entry["access"].text == "limited" {
        ChatReadCache.shared.evictSubtree(scope: api.cacheScope, path: "/api/v1/tasks/projects/" + seg)
      }
      let boards = try await boardsReq.items
      let chosen = boards.first { $0.id == selectedBoardID }
        ?? boards.first { $0["isDefault"].yes }
        ?? boards.first
      var tasks: [ChatValue] = []
      if let board = chosen {
        let path = "/api/v1/tasks/projects/" + seg + "/boards/" + ClientsLink.segment(board.id) + "/tasks"
        let resp = try await api.get(path, forceNetwork: true)
        tasks = resp["tasks"].items.isEmpty ? resp.items : resp["tasks"].items
      }
      guard !Task.isCancelled, api.isActive else { return }
      let archived = !project["archivedAt"].text.isEmpty
      let canWrite = !archived && (project["viewerCanWrite"].yes || entry["access"].text == "full")
      let state = BoardState(
        project: project, boards: boards, activeBoard: chosen, tasks: tasks, canWrite: canWrite)
      phase = .loaded(state)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      let status = (error as? ChatFailure)?.status ?? 0
      if !hadLoaded || status == 403 || status == 404 || status == 410 {
        phase = .failed(projectsText("board.tasksError"))
      }
    }
  }
}

private struct IdentifiableID: Identifiable {
  let id: String
}

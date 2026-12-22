import NessieUI
import SwiftUI

/// `/projects/:projectId/boards/:boardId/settings` — Native board settings (General, Columns, Labels, Types, Watchers).
struct ProjectBoardSettingsPage: View {
  let api: ChatAPI
  let projectID: String
  let boardID: String
  let initialTab: String
  let navigate: (String) -> Void

  @State private var tab: String
  @State private var phase: NessieLoadPhase<BoardConfigData> = .loading
  @State private var boardName = ""
  @State private var newColumnName = ""
  @State private var newLabelName = ""
  @State private var saving = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct BoardConfigData {
    let board: ChatValue
    let labels: [ChatValue]
    let types: [ChatValue]
    let watchers: [ChatValue]
  }

  init(api: ChatAPI, projectID: String, boardID: String, initialTab: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.projectID = projectID
    self.boardID = boardID
    self.initialTab = initialTab
    self.navigate = navigate
    _tab = State(initialValue: initialTab)
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieTabStrip(selection: $tab, tabs: [
        NessieTab("general", projectsText("boardSettings.general")),
        NessieTab("columns", projectsText("boardSettings.columns")),
        NessieTab("labels", projectsText("boardSettings.labels")),
        NessieTab("types", projectsText("taskTypes.title")),
        NessieTab("watchers", projectsText("boardSettings.watchers"))
      ])
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { data in
        switch tab {
        case "columns": columnsTab(data.board)
        case "labels": labelsTab(data.labels)
        case "types": typesTab(data.types)
        case "watchers": watchersTab(data.watchers)
        default: generalTab()
        }
      })
    }
    .navigationTitle(projectsText("boardSettings.title"))
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @ViewBuilder private func generalTab() -> some View {
    NessieFormField(projectsText("boardSettings.boardName"), isRequired: true) {
      NessieTextField(projectsText("boardSettings.boardName"), text: $boardName)
    }
    .nessiePageMargin()
    NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: saving) {
      Task { await saveBoardName() }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func columnsTab(_ board: ChatValue) -> some View {
    NessieSection(projectsText("boardSettings.columns")) {
      ForEach(board["columns"].items, id: \.id) { col in
        NessieListRow(
          projectsColumnName(col),
          subtitle: col["category"].text,
          leading: .icon(.columns)
        )
      }
      HStack(spacing: NessieSpace.s8) {
        NessieTextField(projectsText("boardSettings.newColumnNamePlaceholder"), text: $newColumnName)
        NessieButton(projectsText("common.add"), size: .compact) { Task { await addColumn() } }
          .disabled(newColumnName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      .padding(.horizontal, NessieSpace.s16)
      .padding(.vertical, NessieSpace.s8)
    }
  }

  @ViewBuilder private func labelsTab(_ labels: [ChatValue]) -> some View {
    NessieSection(projectsText("boardSettings.labels")) {
      if labels.isEmpty {
        NessieEmptyState(projectsText("labelSettings.empty"), icon: .bookmark)
      } else {
        ForEach(labels, id: \.id) { label in
          NessieListRow(label["name"].text, leading: .dot(.accent))
        }
      }
      HStack(spacing: NessieSpace.s8) {
        NessieTextField(projectsText("labelSettings.labelNamePlaceholder"), text: $newLabelName)
        NessieButton(projectsText("common.add"), size: .compact) { Task { await addLabel() } }
          .disabled(newLabelName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      .padding(.horizontal, NessieSpace.s16)
      .padding(.vertical, NessieSpace.s8)
    }
  }

  @ViewBuilder private func typesTab(_ types: [ChatValue]) -> some View {
    NessieSection(projectsText("taskTypes.title")) {
      ForEach(types, id: \.id) { item in
        NessieListRow(
          item["name"].text,
          subtitle: item["role"].text,
          leading: .icon(.shapes)
        )
      }
    }
  }

  @ViewBuilder private func watchersTab(_ watchers: [ChatValue]) -> some View {
    NessieSection(projectsText("boardSettings.watchers")) {
      if watchers.isEmpty {
        NessieEmptyState(projectsText("common.pagination.empty"), icon: .eye)
      } else {
        ForEach(watchers, id: \.self) { watcher in
          NessieListRow(
            watcher["displayName"].text.isEmpty ? watcher["userId"].text : watcher["displayName"].text,
            leading: .icon(.person)
          )
        }
      }
    }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let pSeg = ClientsLink.segment(projectID)
      let bSeg = ClientsLink.segment(boardID)
      async let boardsReq = api.get("/api/v1/tasks/projects/" + pSeg + "/boards")
      async let labelsReq = try? api.get("/api/v1/tasks/projects/" + pSeg + "/boards/" + bSeg + "/labels")
      async let typesReq = try? api.get("/api/v1/tasks/projects/" + pSeg + "/boards/" + bSeg + "/types")
      async let watchReq = try? api.get("/api/v1/tasks/projects/" + pSeg + "/boards/" + bSeg + "/watchers")
      let boards = try await boardsReq.items
      guard let board = boards.first(where: { $0.id == boardID }) else {
        phase = .failed(projectsText("boardSettings.loadError"))
        return
      }
      let labels = await labelsReq?.items ?? []
      let types = await typesReq?.items ?? []
      let watchers = await watchReq?.items ?? []
      guard !Task.isCancelled, api.isActive else { return }
      boardName = board["name"].text
      phase = .loaded(BoardConfigData(board: board, labels: labels, types: types, watchers: watchers))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("boardSettings.loadError"))
    }
  }

  private func saveBoardName() async {
    let trimmed = boardName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards/" + ClientsLink.segment(boardID)
      _ = try await api.get(path, "PATCH", ["name": trimmed])
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("boardSettings.saveError"))
    }
  }

  private func addColumn() async {
    let trimmed = newColumnName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    newColumnName = ""
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID)
      + "/boards/" + ClientsLink.segment(boardID) + "/columns"
    _ = try? await api.get(path, "POST", ["name": trimmed, "category": "todo"])
    revision += 1
  }

  private func addLabel() async {
    let trimmed = newLabelName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    newLabelName = ""
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID)
      + "/boards/" + ClientsLink.segment(boardID) + "/labels"
    _ = try? await api.get(path, "POST", ["name": trimmed])
    revision += 1
  }
}

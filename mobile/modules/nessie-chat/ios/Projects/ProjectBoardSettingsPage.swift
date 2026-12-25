import NessieUI
import SwiftUI

/// `/projects/:projectId/boards/:boardId/settings` — the board's name, icon and removal, its columns,
/// labels, types and watchers, and the teams it is shared with. An archived board shows what it holds.
struct ProjectBoardSettingsPage: View {
  let navigate: (String) -> Void
  @StateObject private var store: BoardSettingsStore
  @State private var tab: String

  private let source: String
  private let provider: String

  /// `source` opens one connected source and `connect` offers one tool, as the web's address does.
  init(
    api: ChatAPI, projectID: String, boardID: String, query: [String: String],
    navigate: @escaping (String) -> Void
  ) {
    self.navigate = navigate
    source = query["source"] ?? ""
    provider = query["connect"] ?? ""
    _store = StateObject(wrappedValue: BoardSettingsStore(api: api, projectID: projectID, boardID: boardID))
    _tab = State(initialValue: query["tab"] ?? "general")
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: refresh) {
      NessieLoadState(store.phase, skeleton: .detail, retry: { Task { await refresh() } }, content: { loaded in
        if loaded.archived {
          BoardArchivedSection(store: store, loaded: loaded, navigate: navigate)
        } else {
          tabs(guest: loaded.guest)
          switch loaded.guest && tab == "sharing" ? "general" : tab {
          case "columns": BoardColumnsTab(store: store, loaded: loaded)
          case "labels": BoardLabelsTab(store: store, loaded: loaded)
          case "types": BoardTypesTab(store: store, loaded: loaded)
          case "watchers": BoardWatchersTab(store: store, loaded: loaded)
          case "sources":
            BoardSourcesTab(store: store, loaded: loaded, provider: provider, initialSource: source)
          case "sharing": BoardSharingTab(store: store)
          default: BoardGeneralTab(store: store, loaded: loaded, navigate: navigate)
          }
        }
      })
    }
    .navigationTitle(projectsText("boardSettings.title"))
    .nessieToast($store.toast)
    .task(id: store.revision) { await store.load() }
  }

  private func tabs(guest: Bool) -> some View {
    let every = [
      NessieTab("general", projectsText("boardSettings.general")),
      NessieTab("columns", projectsText("boardSettings.columns")),
      NessieTab("watchers", projectsText("boardSettings.watchers")),
      NessieTab("labels", projectsText("boardSettings.labels")),
      NessieTab("types", projectsText("taskTypes.title")),
      NessieTab("sources", projectsText("projectSettings.sectionLabels.sources")),
      NessieTab("sharing", projectsText("boardSharing.title"))
    ]
    return NessieTabStrip(selection: $tab, tabs: guest ? Array(every.dropLast()) : every)
  }

  private func refresh() async { store.revision += 1 }
}

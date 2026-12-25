import NessieUI
import SwiftUI

/// What was last written down in a project, newest first, on the project's overview.
struct DocsRecentSection: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var revision = 0

  private var path: String {
    docsQuery("/api/v1/knowledge/recent-pages", ["projectId": projectID, "limit": "12"])
  }

  var body: some View {
    NessieSection(docsText("recent.title")) {
      switch phase {
      case .loading:
        NessieSpinner()
      case .failed(let message):
        NessieErrorState(message, layout: .inline) { revision += 1 }
      case .loaded(let pages):
        if pages.isEmpty { NessieEmptyState(docsText("recent.empty"), icon: .document) }
        ForEach(pages, id: \.id) { page in
          NessieListRow(
            page["title"].text.isEmpty ? projectsText("common.activity.untitled") : page["title"].text,
            subtitle: docsDetails(page["spaceName"].text, DevTime.relative(page["updatedAt"].text)),
            leading: .icon(DocsPage(page)?.icon ?? .fileText, tone: .info),
            accessory: .chevron
          ) { navigate(address(page)) }
        }
      }
      NessieListRow(docsText("recent.open"), leading: .icon(.folder, tone: .accent), accessory: .chevron) {
        navigate(ProjectsRoute.project(projectID, tab: "docs"))
      }
    }
    .task(id: revision) { await reload() }
    .modifier(ClientsInboxLive(
      api: api, key: "docs:recent:" + projectID, interval: 60, events: ["directory.updated"]
    ) { await reload() })
  }

  private func address(_ page: ChatValue) -> String {
    ProjectsRoute.project(projectID, tab: "docs")
      + docsQuery("", ["spaceId": page["spaceId"].text, "pageId": page.id])
  }

  @MainActor private func reload() async {
    if case .loaded = phase {
    } else if let cached = api.cachedGet(path) {
      phase = .loaded(cached.items)
    }
    do {
      let pages = try await api.get(path).items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(pages)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(docsText("recent.error"))
    }
  }
}

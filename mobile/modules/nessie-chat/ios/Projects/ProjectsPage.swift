import NessieUI
import SwiftUI

/// The native Projects host on iOS. Routes every `/projects*` address to its SwiftUI screen
/// built from `NessieUI` components and tied to the active team grant.
struct ProjectsPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
  let action: ChatAction
  @State private var visible = false

  var body: some View {
    Group {
      if let route = ProjectsRoute(path: path) {
        page(route).navigationBarTitleDisplayMode(.inline)
      } else {
        ClientsUnavailableView()
      }
    }
    .id(path)
    .id(ObjectIdentifier(api.drafts))
    .environment(\.nativeClientsPageVisible, visible)
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .tint(palette.link)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.projects")
  }

  private func navigate(_ destination: String) {
    guard api.isActive, destination.hasPrefix("/"), !destination.hasPrefix("//") else { return }
    action("navigate", destination)
  }

  @ViewBuilder private func page(_ route: ProjectsRoute) -> some View {
    switch route.section {
    case .menu:
      if UIDevice.current.userInterfaceIdiom == .phone {
        ProjectsMenuPage(api: api, navigate: navigate)
      } else {
        ProjectsDirectoryPage(api: api, navigate: navigate)
      }
    case .directory:
      ProjectsDirectoryPage(api: api, navigate: navigate)
    case .sharedBoard:
      ProjectSharedBoardPage(api: api, shareID: route.value(2), navigate: navigate)
    case .securityProject:
      ProjectSecurityPage(api: api, projectID: route.value(2), navigate: navigate)
    case .securityFinding:
      ProjectSecurityFindingPage(api: api, projectID: route.value(2), findingID: route.value(4), navigate: navigate)
    case .overview:
      ProjectOverviewPage(api: api, projectID: route.projectID, navigate: navigate)
    case .board:
      ProjectBoardPage(
        api: api, projectID: route.projectID, initialBoardID: route.query["board"],
        initialTaskID: route.query["task"], navigate: navigate)
    case .backlog:
      ProjectBacklogPage(api: api, projectID: route.projectID, navigate: navigate)
    case .insights:
      ProjectInsightsPage(api: api, projectID: route.projectID, navigate: navigate)
    case .docs:
      ProjectDocsPage(
        api: api, projectID: route.projectID, initialSpaceID: route.query["spaceId"] ?? route.parts.dropFirst(4).first,
        initialPageID: route.query["pageId"], navigate: navigate)
    case .tables:
      ProjectTablesPage(
        api: api, projectID: route.projectID,
        tableID: route.parts.count >= 5 && route.parts[4] != "import" ? route.value(4) : nil,
        rowID: route.parts.count >= 7 ? route.value(6) : nil,
        navigate: navigate)
    case .dashboards:
      ProjectDashboardsListPage(api: api, projectID: route.projectID, navigate: navigate)
    case .dashboard:
      ProjectDashboardDetailPage(api: api, projectID: route.projectID, dashboardID: route.value(3), navigate: navigate)
    case .settings:
      ProjectSettingsNativePage(
        api: api, projectID: route.projectID, initialSection: route.query["section"] ?? "general", navigate: navigate)
    case .boardSettings:
      ProjectBoardSettingsPage(
        api: api, projectID: route.projectID, boardID: route.value(3),
        initialTab: route.query["tab"] ?? "general", navigate: navigate)
    case .knowledge:
      KnowledgeBaseNativePage(api: api, route: route, navigate: navigate)
    case .search:
      GlobalSearchNativePage(
        api: api, initialQuery: route.query["query"] ?? "",
        initialMode: route.query["mode"] ?? "fulltext", navigate: navigate)
    case .news:
      NewsNativePage(api: api, navigate: navigate)
    case .feedback:
      FeedbackNativePage(api: api)
    }
  }
}

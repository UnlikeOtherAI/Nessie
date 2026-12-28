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
    .id(identity)
    .id(ObjectIdentifier(api.drafts))
    .environment(\.nativeClientsPageVisible, visible)
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .tint(palette.link)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.projects")
  }

  /// A board's filters and the ticket open over a board or an overview are its query: changing one keeps
  /// the screen and what it has read.
  private var identity: String {
    switch ProjectsRoute(path: path)?.section {
    case .board, .overview: return ChatPath.pathname(path)
    default: return path
    }
  }

  private func navigate(_ destination: String) {
    act("navigate", destination)
  }

  /// An address that belongs to the other kind of project moves there without leaving a step behind.
  private func redirect(_ destination: String) {
    act("replace", destination)
  }

  private func act(_ kind: String, _ destination: String) {
    guard api.isActive, destination.hasPrefix("/"), !destination.hasPrefix("//") else { return }
    action(kind, destination)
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
      ProjectSharedBoardPage(
        api: api, shareID: route.value(2), initialTask: route.query["task"] ?? "", navigate: navigate)
    case .securityProject, .architecture:
      let security = route.section == .securityProject
      ProjectReviewPage(
        api: api, projectID: route.value(security ? 2 : 1), security: security, query: route.query,
        navigate: navigate, redirect: redirect)
    case .securityFinding, .architectureFinding:
      let security = route.section == .securityFinding
      ProjectReviewFindingPage(
        api: api, projectID: route.value(security ? 2 : 1), findingID: route.value(4), security: security,
        navigate: navigate, redirect: redirect)
    case .overview:
      ProjectOverviewPage(
        api: api, projectID: route.projectID, requestedTask: route.query["task"] ?? "", navigate: navigate)
    case .board:
      ProjectBoardPage(
        api: api, projectID: route.projectID, requested: TicketBoardAddress(query: route.query),
        navigate: navigate)
    case .backlog:
      ProjectBacklogPage(api: api, projectID: route.projectID, navigate: navigate)
    case .insights:
      ProjectInsightsPage(api: api, projectID: route.projectID, navigate: navigate)
    case .docs:
      ProjectDocsPage(api: api, route: route, navigate: navigate)
    case .tables:
      ProjectTablesPage(
        api: api, projectID: route.projectID,
        tableID: route.parts.count >= 5 ? route.value(4) : nil,
        rowID: route.parts.count >= 7 ? route.value(6) : nil,
        view: route.query["view"], importLink: TableImportLink(query: route.query),
        opensCreate: route.query["create"] == "1", navigate: navigate)
    case .dashboards:
      ProjectDashboardsListPage(api: api, projectID: route.projectID, navigate: navigate)
    case .dashboard:
      ProjectDashboardDetailPage(api: api, route: route, navigate: navigate)
    case .settings:
      if route.query["section"] == "sources", let source = route.query["source"], !source.isEmpty {
        ProjectSourceLinkPage(api: api, projectID: route.projectID, sourceID: source, navigate: navigate)
      } else {
        ProjectSettingsNativePage(
          api: api, projectID: route.projectID, initialSection: route.query["section"] ?? "general",
          createsBoard: route.query["create"] == "board", navigate: navigate)
      }
    case .boardSettings:
      ProjectBoardSettingsPage(
        api: api, projectID: route.projectID, boardID: route.value(3),
        query: route.query, navigate: navigate)
    case .knowledge:
      KnowledgeBaseNativePage(
        api: api, route: route, navigate: navigate, signOut: { action("logout", "") })
    case .search:
      GlobalSearchNativePage(
        api: api, initialQuery: route.query["query"] ?? "",
        initialMode: route.query["mode"], navigate: navigate)
    case .news:
      NewsNativePage(api: api, navigate: navigate)
    case .feedback:
      FeedbackNativePage(api: api)
    case .browserWindow:
      ChannelBrowserWindowPage(api: api, session: route.value(1)) { action("back", "") }
    }
  }
}

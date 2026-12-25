import NessieUI
import SwiftUI

/// `/projects/:projectId/dashboards` — the project's dashboards: search them or start one.
struct ProjectDashboardsListPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @State private var dashboards: [DashboardSummary]?
  @State private var failed = false
  @State private var query = ""
  @State private var creating = false
  /// A live project the reader may change.
  @State private var canCreate = false
  @State private var toast: NessieToast?

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: refresh) {
      ProjectSectionTabs(projectID: projectID, active: .dashboards, navigate: navigate)
      if let dashboards {
        list(dashboards)
      } else if failed {
        NessieEmptyState(dashboardsText("projects.dashboardList.loadError"), icon: .dashboard) {
          NessieButton(dashboardsText("retry")) { Task { await reload() } }
        }
      } else {
        NessieSpinner(dashboardsText("projects.dashboardList.loading"))
      }
    }
    .navigationTitle(projectsText("navigation.tileLabels.dashboards"))
    .nessieToast($toast)
    .modifier(ClientsInboxLive(
      api: api, key: "dashboards:\(projectID)", interval: 60,
      events: ["dashboard.updated", "directory.updated"]
    ) { await reload() })
    .task { await reload() }
    .task { await readProject() }
  }

  @ViewBuilder private func list(_ all: [DashboardSummary]) -> some View {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let items = term.isEmpty ? all : all.filter { $0.title.localizedCaseInsensitiveContains(term) }
    if !all.isEmpty {
      NessieSearchField(text: $query, placeholder: dashboardsText("projects.dashboardList.search"))
        .nessiePageMargin()
    }
    if all.isEmpty {
      NessieEmptyState(
        dashboardsText("projects.dashboardList.emptyTitle"),
        message: dashboardsText("projects.dashboardList.emptyBody"), icon: .dashboard
      ) {
        if canCreate {
          NessieButton(dashboardsText("projects.dashboardList.startChat"), isLoading: creating) {
            Task { await create(designer: true) }
          }
        }
      }
    } else if items.isEmpty {
      NessieEmptyState(dashboardsText("projects.dashboardList.noSearchMatch"), icon: .dashboard)
    } else {
      NessieSection {
        ForEach(items) { dashboard in
          NessieListRow(
            dashboard.title, subtitle: subtitle(dashboard), leading: .icon(.dashboard, tone: .info),
            accessory: .chevron
          ) { navigate(ProjectsRoute.dashboard(projectID, dashboard.id)) }
        }
      }
    }
    if canCreate {
      NessieButtonRow {
        NessieButton(dashboardsText("projects.dashboardList.askDesigner"), variant: .primary, isLoading: creating) {
          Task { await create(designer: true) }
        }
        NessieButton(dashboardsText("projects.dashboardList.blank"), isLoading: creating) {
          Task { await create(designer: false) }
        }
      }
      .nessiePageMargin()
    }
  }

  private func readProject() async {
    do {
      let projects = try await api.get("/api/v1/tasks/projects")
      let project = projects.items.first { $0["id"].text == projectID }
      canCreate = project.map { $0["archivedAt"] == .null && $0["viewerCanWrite"] != .flag(false) } ?? false
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The project was not read: %@", error.localizedDescription)
      toast = NessieToast(dashboardsText("projects.dashboardList.loadError"))
    }
  }

  private func subtitle(_ dashboard: DashboardSummary) -> String {
    let parts = [
      dashboardAgo(dashboard.updatedAt),
      dashboard.createdByAgent ? dashboardsText("projects.dashboardList.builtByAgent") : nil
    ]
    return parts.compactMap { $0 }.joined(separator: " · ")
  }

  /// A pull: asks the server even within moments of the last read.
  @MainActor private func refresh() async {
    api.noteMutation()
    await reload()
  }

  @MainActor private func reload() async {
    let path = dashboardsRoot + "?projectId=" + ClientsLink.segment(projectID)
    if dashboards == nil, let kept = api.cachedGet(path) {
      dashboards = kept.items.compactMap(DashboardSummary.init)
    }
    do {
      let value = try await api.get(path)
      dashboards = value.items.compactMap(DashboardSummary.init)
      failed = false
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The list was not read: %@", error.localizedDescription)
      if readAccessLost(error) { dashboards = nil }
      failed = dashboards == nil
      if dashboards != nil { toast = NessieToast(dashboardsText("projects.dashboardList.loadError")) }
    }
  }

  /// A new dashboard, opened as it is or with Dashboard Designer beside it.
  private func create(designer: Bool) async {
    guard !creating else { return }
    creating = true
    defer { creating = false }
    do {
      let created = try await api.get(dashboardsRoot, "POST", [
        "projectId": projectID, "title": dashboardsText("projects.dashboardList.untitled")
      ])
      guard let id = created["id"].dashboardString else { throw DashboardFailure() }
      navigate(ProjectsRoute.dashboard(projectID, id) + (designer ? "/designer" : ""))
    } catch {
      NSLog("[NessieDashboards] A dashboard was not created: %@", error.localizedDescription)
      toast = NessieToast(dashboardsText("projects.dashboardList.createFailed"))
    }
  }
}

/// One dashboard, from its project, its designer address or the conversation that showed it.
struct ProjectDashboardDetailPage: View {
  let api: ChatAPI
  let route: ProjectsRoute
  let navigate: (String) -> Void

  var body: some View {
    let fromThread = route.parts.first == "channels"
    let dashboardID = route.value(fromThread ? 5 : 3)
    let designer = !fromThread && route.parts.count > 4
      ? DashboardDesignerLink(replyID: route.parts.count == 7 && route.parts[5] == "replies" ? route.value(6) : nil)
      : nil
    DashboardPage(api: api, dashboardID: dashboardID, designer: designer, notes: fromThread, navigate: navigate)
      .id(dashboardID)
  }
}

import NessieUI
import SwiftUI

/// `/projects/:projectId/dashboards` — List, search, and create project dashboards natively.
struct ProjectDashboardsListPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var query = ""
  @State private var creating = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .dashboards, navigate: navigate)
      NessieSearchField(text: $query, placeholder: projectsText("dashboardList.search"))
        .nessiePageMargin()
      NessieLoadState(loader.phase, skeleton: .cards, retry: { revision += 1 }, content: { data in
        let items = filtered(data.items)
        if items.isEmpty {
          NessieEmptyState(
            query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
              ? projectsText("dashboardList.emptyTitle") : projectsText("dashboardList.noSearchMatch"),
            message: projectsText("dashboardList.emptyBody"),
            icon: .dashboard
          ) {
            NessieButton(projectsText("dashboardList.blank"), variant: .primary, isLoading: creating) {
              Task { await createBlank() }
            }
          }
        } else {
          NessieSection {
            ForEach(items, id: \.id) { dash in
              NessieListRow(
                dash["title"].text,
                subtitle: DevTime.relative(dash["updatedAt"].text),
                leading: .icon(.dashboard, tone: .info),
                accessory: .chevron
              ) { navigate(ProjectsRoute.dashboard(projectID, dash.id)) }
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      NessieFAB(.plus, label: projectsText("dashboardList.blank")) { Task { await createBlank() } }
        .padding(NessieSpace.s16)
    }
    .navigationTitle(projectsText("navigation.tileLabels.dashboards"))
    .nessieToast($toast)
    .modifier(ClientsInboxLive(
      api: api, key: "dashboards:\(projectID)", interval: 60,
      events: ["dashboard.updated", "directory.updated"]
    ) { await reload() })
    .task(id: revision) { await reload() }
  }

  private func filtered(_ items: [ChatValue]) -> [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return items }
    return items.filter { $0["title"].text.localizedCaseInsensitiveContains(term) }
  }

  @MainActor private func reload() async {
    let path = "/api/v1/integrations/dashboards?projectId=" + ClientsLink.segment(projectID)
    await loader.load(api: api, path: path, errorKey: "dashboardList.loadError")
  }

  private func createBlank() async {
    guard !creating else { return }
    creating = true
    defer { creating = false }
    do {
      let created = try await api.get("/api/v1/integrations/dashboards", "POST", [
        "projectId": projectID,
        "title": projectsText("dashboardList.untitled")
      ])
      if !created.id.isEmpty { navigate(ProjectsRoute.dashboard(projectID, created.id)) }
    } catch {
      toast = NessieToast(projectsText("dashboardList.createFailed"))
    }
  }
}

/// `/projects/:projectId/dashboards/:dashboardId` — Native dashboard widget renderer with refresh, rename, delete.
struct ProjectDashboardDetailPage: View {
  let api: ChatAPI
  let projectID: String
  let dashboardID: String
  let navigate: (String) -> Void

  @StateObject private var loader = ProjectsReadModel()
  @State private var widgetData: [String: ChatValue] = [:]
  @State private var confirmDelete = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(loader.phase, skeleton: .cards, retry: { revision += 1 }, content: { dash in
        NessiePageHeader(dash["title"].text, subtitle: DevTime.relative(dash["updatedAt"].text))
        let widgets = dash["widgets"].items
        if widgets.isEmpty {
          NessieEmptyState(projectsText("dashboardList.emptyTitle"), icon: .dashboard)
        } else {
          ForEach(widgets, id: \.id) { widget in
            widgetCard(widget)
          }
        }
      })
    }
    .navigationTitle(navTitle)
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Menu {
          Button(projectsText("knowledge.refresh")) { revision += 1 }
          Button(projectsText("common.delete"), role: .destructive) { confirmDelete = true }
        } label: {
          NessieIcon(.more, role: .ink)
        }
      }
    }
    .nessieConfirm(
      projectsText("common.delete"),
      isPresented: $confirmDelete,
      confirmTitle: projectsText("common.delete"),
      cancelTitle: projectsText("common.cancel")
    ) { Task { await deleteDashboard() } }
    .nessieToast($toast)
    .modifier(ClientsInboxLive(
      api: api, key: "dashboard:\(dashboardID)", interval: 60,
      events: ["dashboard.updated", "directory.updated"]
    ) { await reload() })
    .task(id: revision) { await reload() }
  }

  private var navTitle: String {
    if case .loaded(let dash) = loader.phase, !dash["title"].text.isEmpty { return dash["title"].text }
    return projectsText("dashboards.title")
  }

  @ViewBuilder private func widgetCard(_ widget: ChatValue) -> some View {
    let data = widgetData[widget.id]
    NessieCard {
      NessieCardHeader(
        widget["title"].text.isEmpty ? widget["kind"].text.capitalized : widget["title"].text,
        eyebrow: widget["kind"].text.uppercased()
      )
      if let data {
        let rows = data["dataset"]["rows"].items.isEmpty ? data["rows"].items : data["dataset"]["rows"].items
        let primaryValue = data["value"].text.isEmpty ? data["formattedValue"].text : data["value"].text
        if !primaryValue.isEmpty {
          NessieStatTile(widget["title"].text, value: primaryValue, caption: data["subtitle"].text)
        } else if !rows.isEmpty {
          ForEach(Array(rows.prefix(10).enumerated()), id: \.offset) { _, row in
            let label = row["label"].text.isEmpty ? row["name"].text : row["label"].text
            let val = row["value"].text.isEmpty ? String(row["count"].count) : row["value"].text
            NessieValueRow(label.isEmpty ? row.id : label, value: val)
          }
        } else if !data["text"].text.isEmpty {
          Text(data["text"].text).nessieText(.body, .ink)
        } else {
          NessieEmptyState(projectsText("common.pagination.empty"), icon: .dashboard)
        }
      } else {
        NessieSpinner()
      }
    }
    .nessiePageMargin()
  }

  @MainActor private func reload() async {
    let seg = ClientsLink.segment(dashboardID)
    await loader.load(api: api, path: "/api/v1/integrations/dashboards/" + seg, errorKey: "dashboardList.loadError")
    if case .loaded(let dash) = loader.phase {
      for widget in dash["widgets"].items {
        let widgetPath = "/api/v1/integrations/dashboard-widgets/" + ClientsLink.segment(widget.id) + "/data"
        if widgetData[widget.id] == nil, let seeded = api.cachedGet(widgetPath) { widgetData[widget.id] = seeded }
        do {
          widgetData[widget.id] = try await api.get(widgetPath, forceNetwork: true)
        } catch {
          let status = (error as? ChatFailure)?.status ?? 0
          if status == 403 || status == 404 || status == 410 { widgetData.removeValue(forKey: widget.id) }
        }
      }
    } else {
      widgetData.removeAll()
    }
  }

  private func deleteDashboard() async {
    do {
      _ = try await api.get("/api/v1/integrations/dashboards/" + ClientsLink.segment(dashboardID), "DELETE")
      navigate(ProjectsRoute.project(projectID, tab: "dashboards"))
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}

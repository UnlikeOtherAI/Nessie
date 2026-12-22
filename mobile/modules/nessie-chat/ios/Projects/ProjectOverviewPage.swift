import NessieUI
import SwiftUI

/// `/projects/:projectId` — Native project overview: stats, boards, dashboards, and quick navigation.
struct ProjectOverviewPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<OverviewData> = .loading
  @State private var revision = 0

  struct OverviewData {
    let project: ChatValue
    let boards: [ChatValue]
    let dashboards: [ChatValue]
    let tasks: [ChatValue]
    let readiness: ChatValue
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .overview, navigate: navigate)
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { data in
        let project = data.project
        let name = project["name"].text.isEmpty ? projectsText("shell.projectSections.overview") : project["name"].text
        let openTasks = data.tasks.filter { $0["status"].text != "done" && $0["archivedAt"].text.isEmpty }
        let doneTasks = data.tasks.filter { $0["status"].text == "done" }

        NessiePageHeader(
          name,
          subtitle: project["description"].text.isEmpty ? nil : project["description"].text,
          eyebrow: project["abbreviation"].text
        ) {
          ProjectSharedTeamAvatars(teams: project["sharedTeams"].items)
        }

        if !project["archivedAt"].text.isEmpty {
          NessieNotice(projectsText("shell.projects.archived"), tone: .warning)
            .nessiePageMargin()
        }

        NessieStatGrid {
          NessieStatTile(projectsText("navigation.tileLabels.board"), value: String(data.boards.count))
          NessieStatTile(projectsText("navigation.tileLabels.backlog"), value: String(openTasks.count), tone: .info)
          NessieStatTile(projectsStatusLabel("done"), value: String(doneTasks.count), tone: .success)
          NessieStatTile(projectsText("navigation.tileLabels.dashboards"), value: String(data.dashboards.count))
        }
        .nessiePageMargin()

        if !data.readiness["kickoff"]["agentId"].text.isEmpty {
          ProjectKickoffCard(
            api: api, projectID: projectID, kickoff: data.readiness["kickoff"],
            canManage: data.readiness["canManage"].yes, navigate: navigate, reload: reload
          )
          .nessiePageMargin()
        }

        ProjectNeedsActionSection(items: data.readiness["needsAction"].items, navigate: navigate)

        NessieSection(projectsText("navigation.tileLabels.board")) {
          if data.boards.isEmpty {
            NessieEmptyState(projectsText("board.noColumns"), icon: .columns)
          } else {
            ForEach(data.boards, id: \.id) { board in
              NessieListRow(
                projectsBoardName(board),
                subtitle: projectsCount("boardDirectory.columnCount", board["columns"].items.count),
                leading: .icon(.columns, tone: .accent),
                accessory: .chevron
              ) {
                navigate(ProjectsRoute.project(projectID, tab: "board") + "?board=" + ClientsLink.segment(board.id))
              }
            }
          }
        }

        if !data.dashboards.isEmpty {
          NessieSection(projectsText("navigation.tileLabels.dashboards")) {
            ForEach(data.dashboards, id: \.id) { dash in
              NessieListRow(
                dash["title"].text,
                leading: .icon(.dashboard, tone: .info),
                accessory: .chevron
              ) { navigate(ProjectsRoute.dashboard(projectID, dash.id)) }
            }
          }
        }

        NessieSection(projectsText("projectSettings.sections")) {
          NessieListRow(
            projectsText("navigation.tileLabels.docs"),
            leading: .icon(.document),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "docs")) }
          NessieListRow(
            projectsText("tables.list.label"),
            leading: .icon(.database),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "docs") + "/tables") }
          NessieListRow(
            projectsText("navigation.tileLabels.insights"),
            leading: .icon(.barChart),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "insights")) }
          NessieListRow(
            projectsText("navigation.tileLabels.settings"),
            leading: .icon(.settings),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "settings")) }
        }
      })
    }
    .navigationTitle(title)
    .task(id: revision) { await reload() }
  }

  private var title: String {
    if case .loaded(let data) = phase, !data.project["name"].text.isEmpty {
      return data.project["name"].text
    }
    return projectsText("shell.projectSections.overview")
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let seg = ClientsLink.segment(projectID)
      async let entryReq = api.get("/api/v1/tasks/projects/" + seg)
      async let boardsReq = try? api.get("/api/v1/tasks/projects/" + seg + "/boards")
      async let dashReq = try? api.get("/api/v1/integrations/dashboards?projectId=" + seg)
      async let tasksReq = try? api.get("/api/v1/tasks?project=" + seg)
      async let readinessReq = try? api.get("/api/v1/tasks/projects/" + seg + "/quality-readiness")
      let entry = try await entryReq
      let project = entry["project"] != .null ? entry["project"] : entry
      let boards = await boardsReq?.items ?? []
      let dashboards = await dashReq?.items ?? []
      let tasks = await tasksReq?.items ?? []
      let readiness = await readinessReq ?? .null
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(
        OverviewData(project: project, boards: boards, dashboards: dashboards, tasks: tasks, readiness: readiness))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("directory.error"))
    }
  }
}

import NessieUI
import OSLog
import SwiftUI

/// `/projects/:projectId` — Native project overview: stats, boards, dashboards, and quick navigation.
/// `?task=` opens that ticket's sheet over it, and closing the sheet leaves the overview.
struct ProjectOverviewPage: View {
  let api: ChatAPI
  let projectID: String
  /// The ticket the address asks for, or nothing.
  let requestedTask: String
  let navigate: (String) -> Void

  @StateObject private var writer: ProjectWriter
  @State private var phase: NessieLoadPhase<OverviewData> = .loading
  @State private var tables = false
  @State private var activeTaskID: String?
  /// The epic a new ticket is being made in, while its sheet is open or about to open.
  @State private var creatingInEpic: String?
  @State private var showCreate = false

  struct OverviewData {
    let project: ChatValue
    let boards: [ChatValue]
    let dashboards: [ChatValue]
    let tasks: [ChatValue]
    let readiness: ChatValue
    /// The sections whose own read failed: each says so and offers the read again.
    let failed: Set<Part>
  }

  enum Part { case boards, dashboards, tasks, readiness }

  init(api: ChatAPI, projectID: String, requestedTask: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.projectID = projectID
    self.requestedTask = requestedTask
    self.navigate = navigate
    _writer = StateObject(wrappedValue: ProjectWriter(api: api, projectID: projectID))
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .overview, navigate: navigate)
      NessieLoadState(phase, skeleton: .detail, retry: { writer.revision += 1 }, content: { data in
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
          NessieStatTile(
            projectsText("navigation.tileLabels.board"), value: count(data.boards.count, data, .boards))
          NessieStatTile(
            projectsText("projectWork.openWork"), value: count(openTasks.count, data, .tasks), tone: .info)
          NessieStatTile(projectsStatusLabel("done"), value: count(doneTasks.count, data, .tasks), tone: .success)
          NessieStatTile(
            projectsText("navigation.tileLabels.dashboards"),
            value: count(data.dashboards.count, data, .dashboards))
        }
        .nessiePageMargin()

        if data.failed.contains(.tasks) { unread("projectWork.tasksError") }
        if data.failed.contains(.readiness) { unread("projectOverview.readinessError") }

        if !data.readiness["kickoff"]["agentId"].text.isEmpty {
          ProjectKickoffCard(
            api: api, projectID: projectID, kickoff: data.readiness["kickoff"],
            canManage: data.readiness["canManage"].yes, navigate: navigate, reload: reload
          )
          .nessiePageMargin()
        }

        ProjectQualitySection(writer: writer, readiness: data.readiness, navigate: navigate)
        ProjectNeedsActionSection(items: data.readiness["needsAction"].items, navigate: navigate)
        ProjectSignalsSections(writer: writer, readiness: data.readiness, navigate: navigate)
        if !data.failed.contains(.tasks) {
          ProjectWorkSection(projectID: projectID, userID: api.userID, tasks: data.tasks, navigate: navigate)
        }

        NessieSection(projectsText("navigation.tileLabels.board")) {
          if data.failed.contains(.boards) {
            unread("boardDirectory.error")
          } else if data.boards.isEmpty {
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

        if project["archivedAt"].text.isEmpty {
          PlannedEvents(api: api, key: "project", value: projectID, own: true, navigate: navigate) { form, _ in
            var next = form
            next.project = projectID
            return next
          }
        }

        if data.failed.contains(.dashboards) {
          NessieSection(projectsText("navigation.tileLabels.dashboards")) { unread("dashboardList.loadError") }
        } else if !data.dashboards.isEmpty {
          NessieSection(projectsText("navigation.tileLabels.dashboards")) {
            ForEach(data.dashboards, id: \.id) { dash in
              NessieListRow(
                dash["title"].text,
                leading: .icon(.dashboard, tone: .info),
                accessory: .chevron
              ) { navigate(ProjectsRoute.dashboard(projectID, dash.id)) }
              LazyVStack(spacing: 0) {
                DashboardPreview(
                  api: api, dashboardID: dash.id, live: false,
                  failure: dashboardsText("projects.dashboardDetail.loadError")
                ) { navigate(ProjectsRoute.dashboard(projectID, dash.id)) }
              }
            }
          }
        }

        DocsRecentSection(api: api, projectID: projectID, navigate: navigate)

        NessieSection(projectsText("projectSettings.sections")) {
          NessieListRow(
            projectsText("navigation.tileLabels.docs"),
            leading: .icon(.document),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "docs")) }
          if tables {
            NessieListRow(
              projectsText("tables.list.label"),
              leading: .icon(.database),
              accessory: .chevron
            ) { navigate(ProjectsRoute.project(projectID, tab: "docs") + "/tables") }
          }
          NessieListRow(
            projectsText("navigation.tileLabels.insights"),
            leading: .icon(.barChart),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "insights")) }
          ProjectDoorwayRows(api: api, projectID: projectID, navigate: navigate)
          NessieListRow(
            projectsText("navigation.tileLabels.settings"),
            leading: .icon(.settings),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "settings")) }
        }
      })
    }
    .navigationTitle(title)
    .sheet(item: Binding(
      get: { activeTaskID.map(IdentifiableID.init) },
      set: { show($0?.id) }
    ), onDismiss: {
      writer.revision += 1
      // A ticket made inside an epic opens its own sheet once the epic's has gone.
      if creatingInEpic != nil { showCreate = true }
    }) { item in
      // The server says who may change the ticket.
      ProjectTicketSheet(
        api: api, projectID: projectID, board: nil, taskID: item.id, canWrite: true,
        onOpenTicket: openTicket, onOpenRoute: navigate,
        onCreateInEpic: { epic in
          creatingInEpic = epic
          show(nil)
        }
      ) { show(nil) }
    }
    .sheet(isPresented: $showCreate, onDismiss: { creatingInEpic = nil }) {
      ProjectTicketSheet(
        api: api, projectID: projectID, board: board(of: creatingInEpic), taskID: nil, canWrite: true,
        inEpic: creatingInEpic ?? ""
      ) {
        showCreate = false
        writer.revision += 1
      }
    }
    .nessieToast($writer.toast)
    .onChange(of: requestedTask, initial: true) { _, task in
      if !task.isEmpty { activeTaskID = task }
    }
    .task { tables = await DocsAPI.tablesEnabled(api) }
    .task(id: writer.revision) { await reload() }
  }

  /// Opens a ticket over the overview, or closes it. The address follows, so a link to the same ticket opens it again.
  private func show(_ task: String?) {
    guard task != activeTaskID else { return }
    activeTaskID = task
    let overview = ProjectsRoute.project(projectID)
    navigate(task.map { overview + "?task=" + ClientsLink.segment($0) } ?? overview)
  }

  /// Another ticket of this project takes the sheet's place; one of another project opens on its own board.
  private func openTicket(_ id: String, in project: String) {
    if project.isEmpty || project == projectID {
      show(id)
    } else {
      show(nil)
      navigate(ProjectsRoute.project(project, tab: "board") + "?task=" + ClientsLink.segment(id))
    }
  }

  /// The board a new ticket of this epic belongs on: the epic's own, else the project's default board.
  private func board(of epic: String?) -> ChatValue? {
    guard case .loaded(let data) = phase else { return nil }
    let task = data.tasks.first { $0.id == epic }
    let placed = [task?["boardPlacement"]["boardId"].text, task?["boardId"].text]
      .compactMap { $0 }.first { !$0.isEmpty }
    return data.boards.first { $0.id == placed } ?? data.boards.first { $0["isDefault"].yes } ?? data.boards.first
  }

  private func count(_ value: Int, _ data: OverviewData, _ part: Part) -> String {
    data.failed.contains(part) ? "—" : String(value)
  }

  private func unread(_ key: String) -> some View {
    NessieErrorState(projectsText(key), layout: .inline) { writer.revision += 1 }
  }

  /// One section's read. Its failure is that section's to say, not the whole page's.
  private func section(_ path: String) async -> ChatValue? {
    do {
      return try await api.get(path, forceNetwork: true)
    } catch {
      ProjectWriter.log.notice("A project section was not read: \(error.localizedDescription, privacy: .public)")
      return nil
    }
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
      async let entryReq = api.get("/api/v1/tasks/projects/" + seg, forceNetwork: true)
      async let boardsReq = section("/api/v1/tasks/projects/" + seg + "/boards")
      async let dashReq = section("/api/v1/integrations/dashboards?projectId=" + seg)
      async let tasksReq = section("/api/v1/tasks?project=" + seg)
      async let readinessReq = section("/api/v1/tasks/projects/" + seg + "/quality-readiness")
      let entry = try await entryReq
      let project = entry["project"] != .null ? entry["project"] : entry
      let (boards, dashboards, tasks, readiness) = await (boardsReq, dashReq, tasksReq, readinessReq)
      guard !Task.isCancelled, api.isActive else { return }
      var failed: Set<Part> = []
      if boards == nil { failed.insert(.boards) }
      if dashboards == nil { failed.insert(.dashboards) }
      if tasks == nil { failed.insert(.tasks) }
      if readiness == nil { failed.insert(.readiness) }
      phase = .loaded(OverviewData(
        project: project, boards: boards?.items ?? [], dashboards: dashboards?.items ?? [],
        tasks: tasks?.items ?? [], readiness: readiness ?? .null, failed: failed))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !projectsAccessLost(error) { return }
      phase = .failed(projectsText("directory.error"))
    }
  }
}

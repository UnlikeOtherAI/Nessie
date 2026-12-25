import NessieUI
import OSLog
import SwiftUI

/// `/projects/:projectId/backlog` — the sprints being planned, the backlog, and the sprints delivered.
struct ProjectBacklogPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @StateObject private var writer: ProjectWriter
  @State private var phase: NessieLoadPhase<BacklogData> = .loading
  @State private var editing: SprintForm?
  @State private var filling: IdentifiableID?
  @State private var acting: IdentifiableID?
  @State private var deleting: ChatValue?
  @State private var creatingTicket = false

  private struct BacklogData {
    let iterations: [ChatValue]
    let tasks: [ChatValue]
    let board: ChatValue?
    let canWrite: Bool

    var planning: [ChatValue] { iterations.filter { $0["status"].text != "completed" } }
    var completed: [ChatValue] { iterations.filter { $0["status"].text == "completed" } }
    var backlog: [ChatValue] { tasks.filter { $0["iterationId"].text.isEmpty } }
  }

  init(api: ChatAPI, projectID: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.projectID = projectID
    self.navigate = navigate
    _writer = StateObject(wrappedValue: ProjectWriter(api: api, projectID: projectID))
  }

  private var actingTask: ChatValue? {
    guard let id = acting?.id else { return nil }
    return held?.tasks.first { $0.id == id }
  }

  private var held: BacklogData? {
    if case .loaded(let data) = phase { return data }
    return nil
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .backlog, navigate: navigate)
      NessieLoadState(phase, skeleton: .list, retry: { writer.revision += 1 }, content: { data in content(data) })
    }
    .navigationTitle(projectsText("navigation.tileLabels.backlog"))
    .nessieSheet(
      projectsText(editing?.id.isEmpty == false ? "backlog.editSprint" : "backlog.addSprint"),
      isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }), size: .large
    ) {
      if let form = editing { ProjectSprintForm(writer: writer, form: form) { editing = nil } }
    }
    .nessieSheet(
      projectsText("backlog.addTickets"),
      isPresented: Binding(get: { filling != nil }, set: { if !$0 { filling = nil } }), size: .large
    ) {
      if let sprint = filling?.id, let data = held {
        ProjectSprintTickets(
          writer: writer, sprintID: sprint,
          candidates: data.backlog.filter { $0["type"]["role"].text != "epic" }
        ) { filling = nil }
      }
    }
    .nessieSheet(
      actingTask.map(projectsTicketTitle) ?? "",
      isPresented: Binding(get: { acting != nil }, set: { if !$0 { acting = nil } }), size: .large
    ) {
      if let data = held, let task = actingTask {
        ProjectBacklogTicket(writer: writer, task: task, sprints: data.planning) {
          acting = nil
          navigate(ProjectsRoute.project(projectID, tab: "board") + "?task=" + ClientsLink.segment(task.id))
        }
      }
    }
    .nessieConfirm(
      projectsText("backlog.deleteSprintTitle", ["name": deleting?["name"].text ?? ""]),
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      message: projectsText("backlog.deleteSprintBody"),
      confirmTitle: projectsText("backlog.delete"),
      cancelTitle: projectsText("common.cancel")
    ) {
      if let sprint = deleting { Task { await delete(sprint.id) } }
    }
    .sheet(isPresented: $creatingTicket) {
      ProjectTicketSheet(
        api: api, projectID: projectID, board: held?.board, taskID: nil, canWrite: true
      ) {
        creatingTicket = false
        writer.revision += 1
      }
    }
    .nessieToast($writer.toast)
    .task(id: writer.revision) { await reload() }
  }

  @ViewBuilder private func content(_ data: BacklogData) -> some View {
    if data.planning.isEmpty {
      NessieSection(projectsText("backlog.sprints")) {
        NessieEmptyState(projectsText("backlog.noSprints"), icon: .calendar)
      }
    }
    ForEach(data.planning, id: \.id) { sprint in sprintSection(sprint, data: data) }
    if data.canWrite {
      NessieSection {
        NessieListRow(projectsText("backlog.addSprint"), leading: .icon(.plus, tone: .accent)) {
          editing = SprintForm()
        }
      }
    }
    NessieSection(projectsText("backlog.title", ["count": String(data.backlog.count)])) {
      if data.canWrite && data.board != nil {
        NessieListRow(projectsText("boardView.newTask"), leading: .icon(.plus, tone: .accent)) {
          creatingTicket = true
        }
      }
      ForEach(data.backlog, id: \.id) { task in row(task, canWrite: data.canWrite) }
      if data.backlog.isEmpty {
        NessieEmptyState(projectsText("backlog.noTasksInSprint"), icon: .checklist)
      }
    }
    if !data.completed.isEmpty {
      NessieSection(projectsText("backlog.completed")) {
        ForEach(data.completed, id: \.id) { sprint in
          NessieListRow(
            sprint["name"].text,
            subtitle: projectsText("backlog.pointsDelivered", [
              "done": String(sprint["pointsDone"].count), "total": String(sprint["pointsTotal"].count)
            ]))
        }
      }
    }
  }

  @ViewBuilder private func sprintSection(_ sprint: ChatValue, data: BacklogData) -> some View {
    let status = sprint["status"].text.isEmpty ? "planned" : sprint["status"].text
    let items = data.tasks.filter { $0["iterationId"].text == sprint.id }
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieCard {
        NessieCardHeader(
          sprint["name"].text,
          eyebrow: projectsText("backlog.iterationSummary", [
            "done": String(sprint["pointsDone"].count), "total": String(sprint["pointsTotal"].count),
            "tasks": String(sprint["taskCount"].count)
          ]),
          status: projectsText("backlog.status." + status), tone: projectsStatusTone(status))
        let note = projectsDetails(sprint["goal"].text, SprintForm.period(sprint))
        if !note.isEmpty {
          Text(note).nessieText(.footnote, .inkMuted)
        }
        if data.canWrite {
          NessieButtonRow {
            if status == "planned" {
              NessieButton(projectsText("backlog.start"), variant: .primary, size: .compact) {
                Task { await act(sprint.id, "start") }
              }
            }
            if status == "active" {
              NessieButton(projectsText("backlog.complete"), variant: .secondary, size: .compact) {
                Task { await act(sprint.id, "complete") }
              }
            }
            NessieButton(projectsText("comments.edit"), variant: .plain, size: .compact) {
              editing = SprintForm(sprint)
            }
            NessieButton(projectsText("backlog.delete"), variant: .plain, size: .compact, destructive: true) {
              deleting = sprint
            }
          }
        }
      }
      .nessiePageMargin()
      NessieSection {
        ForEach(items, id: \.id) { task in row(task, canWrite: data.canWrite) }
        if items.isEmpty {
          NessieEmptyState(projectsText("backlog.noTasksInSprint"), icon: .checklist)
        }
        if data.canWrite {
          NessieListRow(projectsText("backlog.addTickets"), leading: .icon(.plus, tone: .accent)) {
            filling = IdentifiableID(id: sprint.id)
          }
        }
      }
    }
  }

  private func row(_ task: ChatValue, canWrite: Bool) -> some View {
    NessieListRow(
      projectsTicketTitle(task),
      subtitle: projectsDetails(task["key"].text, projectsWaitingFor(task)),
      meta: ProjectBacklogTicket.points(task),
      leading: projectsTicketMark(task["type"]),
      accessory: .pill(projectsStatusLabel(task["status"].text), tone: projectsStatusTone(task["status"].text))
    ) {
      if canWrite {
        acting = IdentifiableID(id: task.id)
      } else {
        navigate(ProjectsRoute.project(projectID, tab: "board") + "?task=" + ClientsLink.segment(task.id))
      }
    }
  }

  private func act(_ id: String, _ action: String) async {
    await writer.change(projectsText("common.forms.actionFailed")) {
      _ = try await api.get("/api/v1/tasks/iterations/" + ClientsLink.segment(id), "PATCH", ["action": action])
    }
  }

  private func delete(_ id: String) async {
    await writer.change(projectsText("common.forms.actionFailed")) {
      _ = try await api.get("/api/v1/tasks/iterations/" + ClientsLink.segment(id), "DELETE")
    }
  }

  @MainActor private func reload() async {
    if held == nil, let seeded = cachedBacklog() { phase = .loaded(seeded) }
    do {
      async let entryRead = api.get(writer.path, forceNetwork: true)
      async let iterationsRead = api.get(writer.path + "/iterations", forceNetwork: true)
      async let boardsRead = api.get(writer.path + "/boards", forceNetwork: true)
      async let tasksRead = api.get(tasksPath, forceNetwork: true)
      let read = backlog(
        entry: try await entryRead, iterations: try await iterationsRead.items,
        boards: try await boardsRead.items, tasks: try await tasksRead.items)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(read)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("The backlog was not read: \(error.localizedDescription, privacy: .public)")
      if held == nil || projectsAccessLost(error) { phase = .failed(projectsText("backlog.error")) }
    }
  }

  private var tasksPath: String { "/api/v1/tasks?project=" + ClientsLink.segment(projectID) }

  /// The backlog as this device last read it, shown while the server is asked again.
  private func cachedBacklog() -> BacklogData? {
    guard let entry = api.cachedGet(writer.path),
      let iterations = api.cachedGet(writer.path + "/iterations")?.items,
      let boards = api.cachedGet(writer.path + "/boards")?.items,
      let tasks = api.cachedGet(tasksPath)?.items
    else { return nil }
    return backlog(entry: entry, iterations: iterations, boards: boards, tasks: tasks)
  }

  private func backlog(
    entry: ChatValue, iterations: [ChatValue], boards: [ChatValue], tasks: [ChatValue]
  ) -> BacklogData {
    let project = entry["project"] != .null ? entry["project"] : entry
    let writable = project["viewerCanWrite"].yes || entry["access"].text == "full"
    let open = tasks.filter { $0["archivedAt"].text.isEmpty && $0["status"].text != "archived" }
    return BacklogData(
      iterations: iterations, tasks: open, board: boards.first { $0["isDefault"].yes } ?? boards.first,
      canWrite: writable && project["archivedAt"].text.isEmpty)
  }
}

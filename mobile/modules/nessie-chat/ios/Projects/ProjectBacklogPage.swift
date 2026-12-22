import NessieUI
import SwiftUI

/// `/projects/:projectId/backlog` — Sprints (planned/active/completed) and unassigned backlog tickets.
struct ProjectBacklogPage: View {
  let api: ChatAPI
  let projectID: String
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<BacklogData> = .loading
  @State private var showCreateSprint = false
  @State private var sprintName = ""
  @State private var creating = false
  @State private var deleteTarget: ChatValue?
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct BacklogData {
    let iterations: [ChatValue]
    let tasks: [ChatValue]
    let canWrite: Bool
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .backlog, navigate: navigate)
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { data in
        let moveTargets = data.iterations.filter { $0["status"].text != "completed" }
        ForEach(data.iterations, id: \.id) { sprint in
          sprintCard(sprint, allTasks: data.tasks, targets: moveTargets, canWrite: data.canWrite)
        }
        let backlogTasks = data.tasks.filter {
          $0["iterationId"].text.isEmpty && $0["archivedAt"].text.isEmpty && $0["status"].text != "archived"
        }
        NessieSectionHeader(projectsText("backlog.backlog"), count: backlogTasks.count)
        NessieSection {
          if backlogTasks.isEmpty {
            NessieEmptyState(projectsText("backlog.noTasksInSprint"), icon: .checklist)
          } else {
            ForEach(backlogTasks, id: \.id) { task in
              backlogRow(task, targets: moveTargets, canWrite: data.canWrite)
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      if case .loaded(let data) = phase, data.canWrite {
        NessieFAB(.plus, label: projectsText("backlog.addSprint")) {
          sprintName = ""
          showCreateSprint = true
        }
        .padding(NessieSpace.s16)
      }
    }
    .navigationTitle(projectsText("navigation.tileLabels.backlog"))
    .nessieSheet(
      projectsText("backlog.addSprint"),
      isPresented: $showCreateSprint,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: sprintName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || creating,
        isLoading: creating
      ) { Task { await createSprint() } }
    ) {
      NessieFormField(projectsText("backlog.sprintName"), isRequired: true) {
        NessieTextField(projectsText("backlog.newSprintPlaceholder"), text: $sprintName)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      projectsText("backlog.deleteSprintTitle"),
      isPresented: Binding(get: { deleteTarget != nil }, set: { if !$0 { deleteTarget = nil } }),
      message: projectsText("backlog.deleteSprintBody"),
      confirmTitle: projectsText("common.delete"),
      cancelTitle: projectsText("common.cancel")
    ) {
      if let target = deleteTarget {
        Task { await deleteSprint(target.id) }
      }
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  private func sprintCard(
    _ sprint: ChatValue, allTasks: [ChatValue], targets: [ChatValue], canWrite: Bool
  ) -> some View {
    let status = sprint["status"].text
    let items = allTasks.filter { $0["iterationId"].text == sprint.id }
    let summary = projectsText("backlog.iterationSummary", [
      "done": String(sprint["pointsDone"].count),
      "total": String(sprint["pointsTotal"].count),
      "tasks": String(sprint["taskCount"].count)
    ])
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieCard {
        NessieCardHeader(
          sprint["name"].text,
          eyebrow: summary,
          status: projectsText("backlog.status." + (status.isEmpty ? "planned" : status)),
          tone: projectsStatusTone(status)
        )
        if canWrite {
          NessieButtonRow {
            if status == "planned" {
              NessieButton(projectsText("backlog.start"), variant: .primary, size: .compact) {
                Task { await sprintAction(sprint.id, action: "start") }
              }
            }
            if status == "active" {
              NessieButton(projectsText("backlog.complete"), variant: .secondary, size: .compact) {
                Task { await sprintAction(sprint.id, action: "complete") }
              }
            }
            NessieButton(projectsText("common.delete"), variant: .plain, size: .compact) {
              deleteTarget = sprint
            }
          }
        }
      }
      .nessiePageMargin()
      if !items.isEmpty {
        NessieSection {
          ForEach(items, id: \.id) { task in
            backlogRow(task, targets: targets, canWrite: canWrite)
          }
        }
      }
    }
  }

  private func backlogRow(_ task: ChatValue, targets: [ChatValue], canWrite: Bool) -> some View {
    let title = task["title"].text.isEmpty ? projectsText("task.untitled") : task["title"].text
    let pts: String? = {
      if case .number(let num) = task["storyPoints"] { return String(Int(num)) + " pts" }
      return nil
    }()
    let isEpic = task["type"]["role"].text == "epic"
    return NessieListRow(
      title,
      subtitle: projectsDetails(task["key"].text, pts, projectsWaitingFor(task)),
      leading: projectsTicketMark(task["type"]),
      accessory: .pill(projectsStatusLabel(task["status"].text), tone: projectsStatusTone(task["status"].text))
    ) {
      navigate(ProjectsRoute.project(projectID, tab: "board") + "?task=" + ClientsLink.segment(task.id))
    }
    .contextMenu {
      if canWrite && !isEpic {
        Button(projectsText("backlog.backlog")) { Task { await moveToSprint(task.id, sprintID: nil) } }
        ForEach(targets, id: \.id) { sprint in
          Button(sprint["name"].text) { Task { await moveToSprint(task.id, sprintID: sprint.id) } }
        }
      }
    }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let seg = ClientsLink.segment(projectID)
      async let projReq = api.get("/api/v1/tasks/projects/" + seg)
      async let iterReq = api.get("/api/v1/tasks/projects/" + seg + "/iterations")
      async let taskReq = api.get("/api/v1/tasks?project=" + seg)
      let entry = try await projReq
      let project = entry["project"] != .null ? entry["project"] : entry
      let iterations = try await iterReq.items
      let tasks = try await taskReq.items
      guard !Task.isCancelled, api.isActive else { return }
      let archived = !project["archivedAt"].text.isEmpty
      let canWrite = !archived && (project["viewerCanWrite"].yes || entry["access"].text == "full")
      phase = .loaded(BacklogData(iterations: iterations, tasks: tasks, canWrite: canWrite))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("board.tasksError"))
    }
  }

  private func createSprint() async {
    let name = sprintName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, !creating else { return }
    creating = true
    defer { creating = false }
    do {
      _ = try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/iterations", "POST", [
        "name": name
      ])
      showCreateSprint = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }

  private func sprintAction(_ id: String, action: String) async {
    _ = try? await api.get("/api/v1/tasks/iterations/" + ClientsLink.segment(id), "PATCH", ["action": action])
    revision += 1
  }

  private func deleteSprint(_ id: String) async {
    _ = try? await api.get("/api/v1/tasks/iterations/" + ClientsLink.segment(id), "DELETE")
    deleteTarget = nil
    revision += 1
  }

  private func moveToSprint(_ taskID: String, sprintID: String?) async {
    let payload: [String: Any] = sprintID.map { ["iterationId": $0] } ?? ["iterationId": NSNull()]
    _ = try? await api.get("/api/v1/tasks/" + ClientsLink.segment(taskID) + "/iteration", "POST", payload)
    revision += 1
  }
}

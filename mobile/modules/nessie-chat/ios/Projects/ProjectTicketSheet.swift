import NessieUI
import SwiftUI

/// Native Ticket Create & Detail sheet for Projects boards & backlog.
struct ProjectTicketSheet: View {
  let api: ChatAPI
  let projectID: String
  let board: ChatValue?
  let taskID: String?
  let canWrite: Bool
  /// A ticket this one depends on, or that waits for it, was opened: its id and its project's.
  var onOpenTicket: (String, String) -> Void = { _, _ in }
  let onDone: () -> Void

  @State private var loading = false
  @State private var loadError: String?
  @State private var saving = false
  @State private var saveError: String?
  @State private var title = ""
  @State private var detail = ""
  @State private var columnID = ""
  /// Where the ticket already is: saving moves it only when the reader chose another column.
  @State private var savedColumnID = ""
  @State private var priority = "medium"
  @State private var storyPoints = ""
  @State private var comments: [ChatValue] = []
  @State private var checklist: [ChatValue] = []
  @State private var activity: [ChatValue] = []
  @State private var newComment = ""
  @State private var newCheckItem = ""
  @State private var taskKey = ""

  private var columns: [ChatValue] { board?["columns"].items ?? [] }

  var body: some View {
    NessieSheetScaffold(
      taskID == nil
        ? projectsText("boardView.newTask")
        : (taskKey.isEmpty ? projectsText("taskDialog.title") : taskKey),
      confirm: canWrite ? NessieSheetAction(
        projectsText("common.save"),
        disabled: title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await save() } } : nil,
      onClose: onDone
    ) {
      if loading {
        NessieSpinner()
      } else if let loadError {
        NessieErrorState(loadError, retry: { Task { await load() } })
      } else {
        if let saveError {
          NessieNotice(saveError, tone: .danger).nessiePageMargin()
        }
        NessieFormField(projectsText("taskDialog.title"), isRequired: true) {
          NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $title)
            .disabled(!canWrite)
        }
        .nessiePageMargin()

        NessieFormField(projectsText("taskDescription.title")) {
          NessieTextArea(projectsText("taskDescription.placeholder"), text: $detail)
            .disabled(!canWrite)
        }
        .nessiePageMargin()

        if !columns.isEmpty {
          NessieFormField(projectsText("taskFields.column")) {
            NessieSelect(
              projectsText("taskFields.column"),
              selection: $columnID,
              options: columns.map { NessieOption($0.id, projectsColumnName($0)) }
            )
            .disabled(!canWrite)
          }
          .nessiePageMargin()
        }

        NessieFormField(projectsText("taskDialog.priority.label")) {
          NessieSegmentedControl(
            projectsText("taskDialog.priority.label"),
            selection: $priority,
            options: ["low", "medium", "high", "urgent"].map {
              NessieOption($0, projectsPriorityLabel($0))
            }
          )
          .disabled(!canWrite)
        }
        .nessiePageMargin()

        NessieFormField(projectsText("backlog.storyPoints")) {
          NessieTextField("0", text: $storyPoints)
            .keyboardType(.numberPad)
            .disabled(!canWrite)
        }
        .nessiePageMargin()

        if let taskID {
          ProjectTicketDependencies(
            api: api, taskID: taskID, projectID: projectID, boardID: board?.id, canWrite: canWrite,
            onOpen: onOpenTicket)
          checklistSection
          commentsSection
          activitySection
        }
      }
    }
    .task { await load() }
  }

  @ViewBuilder private var checklistSection: some View {
    NessieSection(projectsText("checklist.title")) {
      ForEach(checklist, id: \.id) { item in
        let done = item["done"].yes || item["checked"].yes
        NessieChoiceRow(item["text"].text.isEmpty ? item["title"].text : item["text"].text, isSelected: done) {
          guard canWrite else { return }
          Task { await toggleChecklistItem(item.id, done: !done) }
        }
      }
      if canWrite {
        HStack(spacing: NessieSpace.s8) {
          NessieTextField(projectsText("checklist.newStep"), text: $newCheckItem)
          NessieButton(projectsText("common.add"), size: .compact) {
            Task { await addChecklistItem() }
          }
          .disabled(newCheckItem.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(.horizontal, NessieSpace.s16)
        .padding(.vertical, NessieSpace.s8)
      }
    }
  }

  @ViewBuilder private var commentsSection: some View {
    NessieSection(projectsText("comments.title")) {
      if comments.isEmpty {
        NessieListRow(projectsText("comments.empty"))
      } else {
        ForEach(comments, id: \.id) { comment in
          NessieListRow(
            comment["body"].text.isEmpty ? comment["content"].text : comment["body"].text,
            subtitle: projectsDetails(comment["authorName"].text, DevTime.relative(comment["createdAt"].text))
          )
        }
      }
      if canWrite {
        HStack(spacing: NessieSpace.s8) {
          NessieTextField(projectsText("comments.writePlaceholder"), text: $newComment)
          NessieButton(projectsText("common.siteAgent.send"), size: .compact) {
            Task { await postComment() }
          }
          .disabled(newComment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(.horizontal, NessieSpace.s16)
        .padding(.vertical, NessieSpace.s8)
      }
    }
  }

  @ViewBuilder private var activitySection: some View {
    if !activity.isEmpty {
      NessieSectionHeader(projectsText("common.activity.title"))
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        ForEach(Array(activity.prefix(15).enumerated()), id: \.offset) { idx, entry in
          NessieTimelineItem(
            entry["summary"].text.isEmpty ? entry["action"].text : entry["summary"].text,
            meta: DevTime.relative(entry["createdAt"].text),
            isLast: idx == min(activity.count, 15) - 1
          )
        }
      }
      .nessiePageMargin()
    }
  }

  private func load() async {
    if columnID.isEmpty { columnID = columns.first?.id ?? "" }
    guard let id = taskID else { return }
    loading = true
    loadError = nil
    defer { loading = false }
    do {
      let seg = ClientsLink.segment(id)
      async let taskReq = api.get("/api/v1/tasks/" + seg)
      async let checkReq = try? api.get("/api/v1/tasks/" + seg + "/checklist")
      async let commentsReq = try? api.get("/api/v1/tasks/" + seg + "/comments")
      async let actReq = try? api.get("/api/v1/tasks/" + seg + "/activity")
      let task = try await taskReq
      let check = await checkReq
      let comm = await commentsReq
      let act = await actReq
      guard !Task.isCancelled, api.isActive else { return }
      taskKey = task["key"].text
      title = task["title"].text
      detail = task["detail"].text
      let col = task["boardPlacement"]["columnId"].text
      columnID = col.isEmpty ? task["columnId"].text : col
      savedColumnID = columnID
      let prio = task["priority"].text
      if !prio.isEmpty { priority = prio }
      if case .number(let pts) = task["storyPoints"] { storyPoints = String(Int(pts)) }
      let steps = check?["steps"].items ?? []
      checklist = steps.isEmpty ? (check?["items"].items ?? []) : steps
      let commentList = comm?["comments"].items ?? []
      comments = commentList.isEmpty ? (comm?.items ?? []) : commentList
      activity = act?["items"].items ?? act?.items ?? []
    } catch {
      loadError = projectsText("board.tasksError")
    }
  }

  private func save() async {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    saveError = nil
    defer { saving = false }
    do {
      var body: [String: Any] = ["title": trimmed, "detail": detail, "priority": priority]
      if let pts = Int(storyPoints.trimmingCharacters(in: .whitespacesAndNewlines)) { body["storyPoints"] = pts }
      if let id = taskID {
        let seg = ClientsLink.segment(id)
        _ = try await api.get("/api/v1/tasks/" + seg, "PATCH", body)
        if !columnID.isEmpty, columnID != savedColumnID {
          _ = try await api.get("/api/v1/tasks/" + seg + "/move", "POST", ["columnId": columnID, "position": 0])
        }
      } else {
        body["projectId"] = projectID
        if let boardID = board?.id, !boardID.isEmpty { body["boardId"] = boardID }
        if !columnID.isEmpty { body["columnId"] = columnID }
        _ = try await api.get("/api/v1/tasks", "POST", body)
      }
      onDone()
    } catch {
      saveError = (error as? ChatFailure)?.message ?? projectsText("common.forms.actionFailed")
    }
  }

  private func toggleChecklistItem(_ itemID: String, done: Bool) async {
    guard let id = taskID else { return }
    _ = try? await api.get("/api/v1/tasks/" + ClientsLink.segment(id) + "/checklist", "PATCH", [
      "action": "update", "stepKey": itemID, "completed": done
    ])
    await load()
  }

  private func addChecklistItem() async {
    let text = newCheckItem.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let id = taskID, !text.isEmpty else { return }
    newCheckItem = ""
    _ = try? await api.get("/api/v1/tasks/" + ClientsLink.segment(id) + "/checklist", "PATCH", [
      "action": "add", "title": text
    ])
    await load()
  }

  private func postComment() async {
    let text = newComment.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let id = taskID, !text.isEmpty else { return }
    newComment = ""
    _ = try? await api.get("/api/v1/tasks/" + ClientsLink.segment(id) + "/comments", "POST", ["body": text])
    await load()
  }
}

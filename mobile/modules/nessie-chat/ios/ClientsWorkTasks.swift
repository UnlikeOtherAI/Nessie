import SwiftUI

private let tasksAPI = "/api/v1/comms/tasks"
private let referenceFields = ["provider", "teamId", "objectId", "recordId"]

struct WorkTasks: View {
  let api: ChatAPI
  let route: WorkRoute
  let navigate: (String) -> Void
  @State private var revision = 0
  private var assignee: String {
    let id = route.value("assignee")
    return id == "all" || UUID(uuidString: id) != nil ? id : "me"
  }
  private var state: String {
    let value = route.value("state")
    return ["history","overdue"].contains(value) ? value : "open"
  }
  private var limit: String {
    let size = route.value("limit")
    return ["10","25","50","100"].contains(size) ? size : "25"
  }
  private var scope: String {
    let filters = [assignee, state, limit] + referenceFields.map { route.value($0) }
    return ([api.userID, api.drafts.scope.organization, api.teamID] + filters)
      .map(workSegment).joined(separator: ":")
  }
  private var cursor: String { route.value("scope") == scope ? route.value("cursor") : "" }
  private var page: Int { cursor.isEmpty ? 0 : min(1_000_000, max(1, Int(route.value("page")) ?? 1)) }
  private var trail: [String] { cursor.isEmpty ? [] : route.values("trail") }
  private func filter(_ key: String, _ value: String) {
    navigate(route.updating([key: value, "cursor": "", "page": "", "scope": "", "direction": ""], trail: []))
  }

  var body: some View {
    ThemedList {
      Section {
        WorkRead(api: api, path: tasksAPI + "/people") { users in
          Picker(workText("tasks.assignee"), selection: Binding(get: { assignee }, set: { filter("assignee", $0) })) {
            Text(workText("tasks.mine")).tag("me")
            Text(workText("tasks.everyone")).tag("all")
            ForEach(users.items, id: \.id) { Text($0.label.isEmpty ? workText("tasks.person") : $0.label).tag($0.id) }
          }
        }
        Picker(workText("tasks.show"), selection: Binding(get: { state }, set: { filter("state", $0) })) {
          ForEach(["open", "overdue", "history"], id: \.self) { Text(workText("tasks." + $0)).tag($0) }
        }
      }
      let path = WorkRoute(tasksAPI).updating(["state": state, "assignee": assignee, "limit": limit, "cursor": cursor,
        "provider": route.value("provider"), "objectId": route.value("objectId"), "recordId": route.value("recordId")])
      WorkRead(api: api, path: path) { data in
        if data["items"].items.isEmpty { Text(workText("tasks.empty")) }
        ForEach(data["items"].items, id: \.self) { item in
          let task = item["task"]
          Button {
            navigate("/comms/tasks/" + workSegment(task.id))
          } label: {
            HStack {
              VStack(alignment: .leading, spacing: 4) {
                Text(task["title"].text).font(.headline)
                Text(item["clientLabel"].text)
                Text(task["assigneeName"].text).foregroundStyle(.secondary)
                if let due = workDate(task["dueDate"].text) {
                  Text(due.formatted()).foregroundStyle(due < Date() && !["done","cancelled"].contains(task["status"].text) ? Color.red : .secondary)
                }
              }
              Spacer()
              Image(systemName: "chevron.right").foregroundStyle(.tertiary)
            }
          }.buttonStyle(.plain)
        }
        HStack {
          Button(workText("common.pagination.previous")) {
            let previous = trail.count == page - 1 ? trail.last ?? "" : ""
            navigate(route.updating(["cursor": previous, "page": previous.isEmpty ? "" : String(page - 1)],
              trail: previous.isEmpty ? [] : Array(trail.dropLast())))
          }.disabled(page == 0 && cursor.isEmpty)
          Spacer()
          let next = data["meta"]["nextCursor"].text
          Button(workText("common.pagination.next")) {
            navigate(route.updating(["cursor": next, "page": String(page + 1), "scope": scope], trail: cursor.isEmpty ? [] : trail + [cursor]))
          }.disabled(next.isEmpty)
        }.buttonStyle(.borderless)
        Picker(workText("common.pagination.itemsPerPage"), selection: Binding(get: { limit }, set: { filter("limit", $0) })) {
          ForEach(["10","25","50","100"], id: \.self) { Text($0).tag($0) }
        }
      }
      Text(workText("tasks.createHint")).foregroundStyle(.secondary)
    }.id(revision).refreshable { revision += 1 }.navigationTitle(workText("tasks.title"))
  }
}

struct WorkTaskDetail: View {
  let api: ChatAPI
  let route: WorkRoute
  let navigate: (String) -> Void
  private var id: String { route.path.components(separatedBy: "/").last ?? "" }
  @State private var saved: ChatValue?
  @State private var loadedTitle = ""
  /// A ticket no client has is the board's own ticket.
  private func notAClientTask(_ error: Error) -> AnyView? {
    guard (error as? ChatFailure)?.code == "CLIENT_TASK_NOT_FOUND" else { return nil }
    return AnyView(TicketByID(api: api, taskID: id, navigate: navigate))
  }
  var body: some View {
    ThemedList {
      if id == "new" {
        let reference = Dictionary(uniqueKeysWithValues: referenceFields.map { ($0, route.value($0)) })
        if ["deepcrm", "hubspot"].contains(reference["provider"] ?? ""), reference["teamId"] == api.teamID,
           reference.values.allSatisfy({ !$0.isEmpty && $0.count <= 200 }) {
          WorkTaskForm(api: api, item: nil, reference: reference, route: route, navigate: navigate, didSave: { saved = $0 })
        } else { Text(workText("tasks.createHint")) }
      } else {
        WorkRead(api: api, path: tasksAPI + "/" + workSegment(id), otherwise: notAClientTask) { loaded in
          let item = saved ?? loaded
          let ref = item["task"]["clientReference"]
          WorkTaskForm(api: api, item: item, reference: Dictionary(uniqueKeysWithValues: referenceFields.map { ($0, ref[$0].text) }),
            route: route, navigate: navigate, didSave: { saved = $0 })
            .onAppear { loadedTitle = item["task"]["title"].text }
        }
      }
    }.navigationTitle(id == "new" ? workText("tasks.add") : loadedTitle.isEmpty ? workText("tasks.title") : loadedTitle)
  }
}

private struct WorkTaskForm: View {
  let api: ChatAPI
  let item: ChatValue?
  let reference: [String: String]
  let route: WorkRoute
  let navigate: (String) -> Void
  let didSave: (ChatValue) -> Void
  @State private var title = ""
  @State private var assignee = ""
  @State private var due = Date()
  @State private var reminder = true
  @State private var reminderTime: Date?
  @State private var reason = ""
  @State private var failed = false
  @State private var write: Task<Void, Never>?
  private var task: ChatValue { item?["task"] ?? .null }
  private var closed: Bool { ["done","cancelled","failed"].contains(task["status"].text) }
  private var action: String { route.value("action") }
  private var recordPath: String { "/comms/records/" + referenceFields.map { workSegment(reference[$0] ?? "") }.joined(separator: "/") }

  var body: some View {
    Section {
      if let item {
        Text(task["title"].text).font(.title2.bold())
        Button(item["clientLabel"].text.isEmpty ? workText("tasks.openRecord") : item["clientLabel"].text) { navigate(recordPath) }
        LabeledContent(workText("tasks.assignee"), value: task["assigneeName"].text)
        LabeledContent(workText("tasks.due"), value: workDate(task["dueDate"].text)?.formatted() ?? "—")
        LabeledContent(workText("tasks.reminder"), value: workDate(task["remindAt"].text)?.formatted() ?? workText("tasks.none"))
      } else {
        Button(workText("tasks.openRecord")) { navigate(recordPath) }
      }
      Text(workText("tasks.timezone", ["timezone": TimeZone.current.identifier])).font(.footnote)
    }
    Section {
      if closed {
        Text(workText("tasks.status." + task["status"].text))
      } else if item == nil || action == "reschedule" {
        if item == nil {
          TextField(workText("tasks.nextStep"), text: $title)
          WorkRead(api: api, path: tasksAPI + "/people") { people in
            Picker(workText("tasks.assignee"), selection: $assignee) {
              ForEach(people.items, id: \.id) { Text($0.label.isEmpty ? workText("tasks.person") : $0.label).tag($0.id) }
            }
          }
        }
        DatePicker(workText("tasks.newDate"), selection: $due)
        Toggle(workText("tasks.remindOnDate"), isOn: $reminder)
        if reminder {
          DatePicker(workText("tasks.reminderTime"), selection: Binding(get: { reminderTime ?? due }, set: { reminderTime = $0 }))
        }
        if item != nil { TextField(workText("tasks.reason"), text: $reason, axis: .vertical) }
        Button(workText(item == nil ? "tasks.add" : "tasks.saveDate")) { submit(item == nil ? "create" : "reschedule") }
          .disabled(item == nil && (assignee.isEmpty || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || title.count > 500) || reason.count > 2000)
      } else if action == "cancel" {
        TextField(workText("tasks.reason"), text: $reason, axis: .vertical)
        Button(workText("tasks.confirmCancel"), role: .destructive) { submit("cancel") }.disabled(reason.count > 2000)
      } else {
        Button(workText("tasks.done")) { submit("complete") }
        Button(workText("tasks.reschedule")) { navigate(route.updating(["action": "reschedule"])) }
        Button(workText("tasks.cancel"), role: .destructive) { navigate(route.updating(["action": "cancel"])) }
      }
      if !closed && item != nil && ["reschedule","cancel"].contains(action) {
        Button(workText("common.back")) { navigate(route.updating(["action": ""])) }
      }
      if failed { Text(workText("tasks.saveFailed")).foregroundStyle(.red) }
      if write != nil { ProgressView() }
    }
    .disabled(write != nil)
    .onChange(of: action, initial: true) { _, _ in
      failed = false
      reason = ""
      assignee = api.userID
      due = workDate(task["dueDate"].text) ?? Date()
      reminderTime = workDate(task["remindAt"].text)
      reminder = item == nil || reminderTime != nil
    }
    .onDisappear { write?.cancel(); write = nil }
    let history = item?["history"].items.filter { ["created","schedule_changed","status_changed"].contains($0["eventType"].text) } ?? []
    if !history.isEmpty {
      Section(workText("tasks.history")) {
        ForEach(history, id: \.id) { event in
          VStack(alignment: .leading) {
            Text(workText("tasks.events." + event["eventType"].text)).font(.headline)
            if let at = workDate(event["createdAt"].text) { Text(at.formatted()).font(.caption) }
            let payload = event["payload"]
            if let from = workDate(payload["from"]["dueDate"].text) { Text(from.formatted() + " →") }
            if let to = workDate(payload["to"]["dueDate"].text) { Text(to.formatted()) }
            if !payload["to"].text.isEmpty { Text(workText("tasks.status." + payload["to"].text)) }
            if !payload["reason"].text.isEmpty { Text(payload["reason"].text) }
          }
        }
      }
    }
  }

  private func submit(_ change: String) {
    guard write == nil else { return }
    let creating = change == "create"
    var body: [String: Any] = creating ? ["title": title, "assigneeUserId": assignee, "clientReference": reference] : ["action": change]
    if creating || change == "reschedule" {
      let formatter = ISO8601DateFormatter()
      body["dueDate"] = formatter.string(from: due)
      body["remindAt"] = reminder ? formatter.string(from: reminderTime ?? due) as Any : NSNull()
    }
    if !creating && !reason.isEmpty { body["reason"] = reason }
    let path = creating ? tasksAPI : tasksAPI + "/" + workSegment(task.id)
    failed = false
    write = Task { @MainActor in
      defer { write = nil }
      do {
        let result = try await api.get(path, "POST", body)
        guard api.isActive, !Task.isCancelled else { return }
        if creating { navigate("/comms/tasks/" + workSegment(result["task"].id)) }
        else {
          didSave(result)
          if !action.isEmpty { navigate(route.updating(["action": ""])) }
        }
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}

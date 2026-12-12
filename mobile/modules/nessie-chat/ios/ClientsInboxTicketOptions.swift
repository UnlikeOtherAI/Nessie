import SwiftUI
import UniformTypeIdentifiers

@Observable final class InboxTicketSelection {
  var board = ""
  var type = ""
  var priority = "medium"
  var parent = ""
  var assignee = ""
  var labels: Set<String> = []
  var due = Date()
  var hasDue = false
  var files: [ChatValue] = []
  var ready = false
  var uploading = false

  func apply(to input: inout [String: Any]) {
    input["boardId"] = board
    input["priority"] = priority
    if !type.isEmpty { input["typeId"] = type }
    if !parent.isEmpty { input["parentTaskId"] = parent }
    if !assignee.isEmpty { input["assigneeUserId"] = assignee }
    if !labels.isEmpty { input["labelIds"] = Array(labels) }
    if hasDue {
      let format = DateFormatter()
      format.locale = Locale(identifier: "en_US_POSIX")
      format.calendar = Calendar(identifier: .gregorian)
      format.dateFormat = "yyyy-MM-dd"
      input["dueDate"] = format.string(from: due)
    }
    if !files.isEmpty { input["attachmentIds"] = files.map(\.id) }
  }
}

struct ClientsInboxTicketOptions: View {
  let api: ChatAPI
  let project: String
  @Bindable var selection: InboxTicketSelection
  @State private var boards: [ChatValue] = []
  @State private var types: [ChatValue] = []
  @State private var labels: [ChatValue] = []
  @State private var people: [ChatValue] = []
  @State private var epics: [ChatValue] = []
  @State private var search = ""
  @State private var error = ""
  @State private var uploading = false
  @State private var retry = 0

  var body: some View {
    Section {
      Picker(inboxText("projects.taskDialog.board"), selection: $selection.board) {
        if boards.isEmpty { Text("—").tag("") }
        ForEach(boards, id: \.id) { Text($0.label).tag($0.id) }
      }
      if selection.ready {
        Picker(inboxText("projects.taskDialog.type"), selection: $selection.type) {
          Text(inboxText("projects.taskDialog.typeNone")).tag("")
          ForEach(types, id: \.id) { Text($0.label).tag($0.id) }
        }
        Picker(inboxText("projects.taskDialog.priority.label"), selection: $selection.priority) {
          ForEach(["low", "medium", "high", "urgent"], id: \.self) { Text(inboxText("projects.taskDialog.priority." + $0)).tag($0) }
        }
        Picker(inboxText("projects.taskDialog.assignee"), selection: $selection.assignee) {
          Text(inboxText("reader.unassigned")).tag("")
          ForEach(people, id: \.self) { person in
            Text(person["displayName"].text.isEmpty ? person["email"].text : person["displayName"].text).tag(person["userId"].text)
          }
        }
        if types.first(where: { $0.id == selection.type })?["role"].text != "epic" {
          DisclosureGroup(inboxText("projects.taskDialog.epic")) {
            TextField(inboxText("search.label"), text: $search)
            Button(inboxText("projects.taskDialog.epicNone")) { selection.parent = "" }
            ForEach(epics, id: \.id) { epic in
              Button { selection.parent = epic.id } label: {
                Label(epic.label, systemImage: selection.parent == epic.id ? "checkmark.circle.fill" : "circle")
              }
            }
          }.task(id: selection.board + ":" + search) { await findEpics() }
        }
        if !labels.isEmpty {
          DisclosureGroup(inboxText("ticketLabels")) {
            ForEach(labels, id: \.id) { row in
              Toggle(row.label, isOn: Binding(get: { selection.labels.contains(row.id) },
                set: { if $0 { selection.labels.insert(row.id) } else { selection.labels.remove(row.id) } }))
            }
          }
        }
        Toggle(inboxText("projects.taskDialog.deadline"), isOn: $selection.hasDue)
        if selection.hasDue { DatePicker(inboxText("projects.taskDialog.deadline"), selection: $selection.due, displayedComponents: .date) }
        Button(inboxText("composer.attachFiles")) { uploading = true }.disabled(selection.uploading || selection.files.count >= 50)
        ForEach(selection.files, id: \.id) { item in
          Button { selection.files.removeAll { $0.id == item.id } } label: { Label(item["filename"].text, systemImage: "xmark.circle") }
            .accessibilityLabel(L("Remove attachment") + ", " + item["filename"].text)
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red); Button(inboxText("tickets.retry")) { retry += 1 } }
    }
    .task(id: project + String(retry)) { await destinations() }
    .task(id: selection.board + String(retry)) { await options() }
    .onChange(of: selection.type) { _, _ in
      if types.first(where: { $0.id == selection.type })?["role"].text == "epic" { selection.parent = "" }
    }
    .fileImporter(isPresented: $uploading, allowedContentTypes: [.item]) { result in
      Task {
        selection.uploading = true
        defer { selection.uploading = false }
        do {
          let url = try result.get()
          let access = url.startAccessingSecurityScopedResource()
          defer { if access { url.stopAccessingSecurityScopedResource() } }
          let file = try await api.upload(Data(contentsOf: url, options: .mappedIfSafe), name: url.lastPathComponent,
            mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
          if api.isActive { selection.files.append(file) }
        } catch { if (error as NSError).code != NSUserCancelledError { self.error = error.localizedDescription } }
      }
    }
  }

  @MainActor private func destinations() async {
    selection.ready = false
    selection.assignee = ""
    selection.board = ""
    boards = []
    guard !project.isEmpty else { return }
    let root = "/api/v1/tasks/projects/" + inboxSegment(project)
    do {
      async let accountRows = api.get(root + "/members")
      let available = try await api.get(root + "/boards").items.filter { $0["managedSourceId"].text.isEmpty }
      let members = (try await accountRows).items
      try Task.checkCancellation()
      people = members
      boards = available
      let key = preferenceKey
      let preferred = UserDefaults.standard.string(forKey: key)
      selection.board = available.first { $0.id == preferred }?.id ?? available.first { $0["isDefault"].yes }?.id ?? available.first?.id ?? ""
      error = ""
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  private var preferenceKey: String { ["clients.ticket.board", api.drafts.scope.endpoint.absoluteString, api.drafts.scope.organization, api.teamID, api.userID, project].joined(separator: "|") }
  @MainActor private func options() async {
    selection.ready = false
    selection.type = ""
    selection.parent = ""
    selection.labels.removeAll()
    types = []
    labels = []
    guard !project.isEmpty, boards.contains(where: { $0.id == selection.board }) else { return }
    let root = "/api/v1/tasks/projects/" + inboxSegment(project) + "/boards/" + inboxSegment(selection.board)
    do {
      async let typeRows = api.get(root + "/types")
      async let labelRows = api.get(root + "/labels")
      let (t, l) = try await (typeRows, labelRows)
      try Task.checkCancellation()
      types = t["types"].items
      labels = l["labels"].items
      selection.ready = true
      UserDefaults.standard.set(selection.board, forKey: preferenceKey)
      error = ""
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  @MainActor private func findEpics() async {
    guard !selection.board.isEmpty else { return }
    do {
      try await Task.sleep(for: .milliseconds(200))
      let data = try await api.get(inboxPath("/api/v1/tasks/search", ["boardId": selection.board,
        "query": search.count < 2 ? "" : search, "isEpic": "true", "limit": "25"]))
      try Task.checkCancellation()
      epics = data.items
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
}

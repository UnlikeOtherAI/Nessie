import SwiftUI

extension ChatPalette {
  /// "in 2 hours" or "3 days ago", in the language the person chose.
  func relative(_ timestamp: String) -> String {
    guard let date = chatDate(timestamp) else { return "" }
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = contentLocale
    formatter.unitsStyle = .full
    return formatter.localizedString(for: date, relativeTo: Date())
  }
}

/// A line a panel's list shows when it has nothing to list, is loading, or has failed.
struct PanelNotice: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var failed = false

  var body: some View {
    Text(text).foregroundStyle(failed ? palette.danger : palette.textMuted).listRowBackground(palette.surface)
  }
}

/// The to-dos of the agent this conversation is with: its checklists and templates, as the
/// agent's page lists them. A row opens that item on the agent's page.
struct AgentTodosPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let agent: ChatValue
  let privateHome: Bool
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var cursor: String?
  @State private var loaded = false
  @State private var loading = false
  @State private var problem: String?
  @State private var creating = false

  private func isTodo(_ item: ChatValue) -> Bool { item["kind"].text == "todo" }

  private func title(_ item: ChatValue) -> String {
    isTodo(item) ? item["todo"]["title"].text : item["template"]["name"].text
  }

  private func path(_ item: ChatValue) -> String {
    let base = "/admin/agents/" + agent.id
    return isTodo(item)
      ? base + "/todos/" + item["todo"].id : base + "/todo-templates/" + item["template"].id
  }

  private func detail(_ item: ChatValue) -> String {
    var parts: [String] = []
    if isTodo(item) {
      let todo = item["todo"]
      let steps = todo["steps"].items
      parts.append(todoStatus(todo["status"].text))
      parts.append("\(steps.filter { $0["status"].text == "completed" }.count)/\(steps.count)")
      if todo["visibility"].text == "private" { parts.append(L("Only you")) }
    } else {
      let template = item["template"]
      parts.append(L("Template"))
      parts.append(templateStatus(template["status"].text))
      if template["visibility"].text == "private" { parts.append(L("Only you")) }
    }
    return parts.joined(separator: " · ")
  }

  private func todoStatus(_ status: String) -> String {
    switch status {
    case "running": return L("In progress")
    case "completed": return L("Completed")
    case "cancelled": return L("Cancelled")
    default: return L("Open")
    }
  }

  private func templateStatus(_ status: String) -> String {
    switch status {
    case "draft": return L("Draft")
    case "archived": return L("Archived")
    default: return L("Active")
    }
  }

  @MainActor private func load(append: Bool = false) async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    var path = "/api/v1/agents/" + agent.id + "/todo-items?limit=25"
    if append, let cursor { path += "&cursor=" + cursor }
    do {
      let page = try await api.page(path, forceNetwork: true)
      try Task.checkCancellation()
      rows = (append ? rows : []) + page["data"].items
      cursor = page["meta"]["hasMore"].yes && !page["meta"]["nextCursor"].text.isEmpty
        ? page["meta"]["nextCursor"].text : nil
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      if chatAccessLost(error) { rows = [] }
      problem = error.localizedDescription
    } catch {}
  }

  var body: some View {
    List {
      Button(L("New to-do")) { creating = true }.listRowBackground(palette.surface)
        .accessibilityIdentifier("nessie.native.chat.todo.new")
      ForEach(rows, id: \.self) { item in
        Button { navigate(path(item)) } label: {
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(title(item)).foregroundStyle(palette.text)
              Text(detail(item)).font(.caption).foregroundStyle(palette.textMuted)
            }
            Spacer()
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(palette.textMuted)
              .accessibilityHidden(true)
          }.contentShape(Rectangle())
        }.listRowBackground(palette.surface)
      }
      if let problem {
        PanelNotice(text: problem + " · " + L("Try again"), failed: true)
          .onTapGesture { Task { await load() } }
      } else if loading && rows.isEmpty {
        ProgressView().listRowBackground(palette.surface)
      } else if loaded && rows.isEmpty {
        PanelNotice(text: L("No to-dos or templates yet."))
      }
      if cursor != nil { Button(L("Load more")) { Task { await load(append: true) } }.listRowBackground(palette.surface) }
    }
    .listStyle(.plain).scrollContentBackground(.hidden).background(palette.surface)
    .foregroundStyle(palette.text).tint(palette.link)
    .task(id: agent.id) { await load() }.refreshable { await load() }
    .sheet(isPresented: $creating) {
      NewTodoSheet(api: api, agent: agent, visibility: visibility) { Task { await load() } }
    }
  }

  /// A personal agent's to-dos, and those in a private home, are the person's own.
  private var visibility: String {
    privateHome || agent["agentKind"].text == "personal_assistant" || !agent["systemSlug"].text.isEmpty
      ? "private" : "team"
  }
}

/// A new to-do: a title and one step per line, saved as the agent's own checklist.
private struct NewTodoSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let agent: ChatValue
  let visibility: String
  let saved: () -> Void
  @State private var title = ""
  @State private var steps = ""
  @State private var saving = false
  @State private var problem: String?

  private var stepTitles: [String] {
    steps.split(whereSeparator: \.isNewline)
      .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }

  private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var valid: Bool {
    !trimmedTitle.isEmpty && trimmedTitle.count <= 120 && !stepTitles.isEmpty && stepTitles.count <= 50
      && stepTitles.allSatisfy { $0.count <= 200 }
  }

  @MainActor private func save() {
    guard valid, !saving else { return }
    saving = true
    Task {
      defer { saving = false }
      do {
        let body: [String: Any] = [
          "title": trimmedTitle, "visibility": visibility,
          "steps": stepTitles.map { ["title": $0, "instructions": ""] },
        ]
        try await api.get("/api/v1/agents/" + agent.id + "/todos", "POST", body)
        saved()
        dismiss()
      } catch { problem = error.localizedDescription }
    }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField(L("Title"), text: $title, prompt: Text(L("Title")).foregroundColor(palette.textMuted))
            .listRowBackground(palette.controlSurface)
        }
        Section {
          TextEditor(text: $steps).frame(minHeight: 120).scrollContentBackground(.hidden)
            .listRowBackground(palette.controlSurface).accessibilityLabel(L("Steps"))
        } header: {
          Text(L("Steps"))
        } footer: {
          Text(L("One step per line."))
        }
        if let problem { Text(problem).foregroundStyle(palette.danger).listRowBackground(palette.surface) }
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .foregroundStyle(palette.text).tint(palette.link)
      .navigationTitle(L("New to-do")).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) { Button(L("Save")) { save() }.disabled(!valid || saving) }
      }
    }
    .background(NativeChatStatusInkObserver())
  }
}

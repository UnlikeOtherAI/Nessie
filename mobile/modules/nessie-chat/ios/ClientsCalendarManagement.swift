import SwiftUI

struct ClientsCalendarManagement: View {
  let api: ChatAPI
  let calendars: [ChatValue]
  let hasProvider: Bool
  let add: (ChatValue) -> Void
  let focus: (ChatValue) -> Void
  let changed: () -> Void
  @State private var projects: [ChatValue] = []
  @State private var name = ""
  @State private var project = ""
  @State private var rename: ChatValue?
  @State private var replacement = ""
  @State private var remove: ChatValue?
  @State private var busy = false
  @State private var problem: String?
  @State private var projectError = false

  var body: some View {
    Section(calendarText("nessie.title")) {
      if !hasProvider && !calendars.contains(where: { $0["mine"].yes }) {
        Button(calendarText("nessie.keepOwn")) { run("/api/v1/comms/calendars", "POST", ["kind": "person"]) }
      }
      ForEach(calendars, id: \.id) { calendar in
        HStack {
          Button(calendarName(calendar)) { focus(calendar) }
          Spacer()
          if calendar["canChange"].yes {
            Menu {
              Button(calendarText("nessie.addEvent")) { add(calendar) }
              if calendar["kind"].text != "person" {
                Button(calendarText("nessie.rename")) { replacement = calendar.label; rename = calendar }
                Button(calendarText("nessie.remove"), role: .destructive) { remove = calendar }
              }
            } label: { Image(systemName: "ellipsis.circle").accessibilityLabel(calendarName(calendar)) }
          }
        }
      }
      DisclosureGroup(calendarText("nessie.new")) {
        TextField(calendarText("nessie.name"), text: $name)
        Picker(calendarText("nessie.for"), selection: $project) {
          Text(calendarText("nessie.forTeam")).tag("")
          ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
        }
        if projectError { Button(calendarText("tryAgain")) { Task { await loadProjects() } } }
        Button(calendarText("nessie.create")) {
          var body = ["name": name.trimmingCharacters(in: .whitespacesAndNewlines), "kind": project.isEmpty ? "team" : "project"]
          if !project.isEmpty { body["projectId"] = project }
          run("/api/v1/comms/calendars", "POST", body) { name = "" }
        }.disabled(!valid(name))
      }
      if let problem { Text(problem).foregroundStyle(.red) }
    }
    .disabled(busy)
    .alert(calendarText("nessie.rename"), isPresented: Binding(get: { rename != nil }, set: { if !$0 { rename = nil } }), presenting: rename) { calendar in
      TextField(calendarText("nessie.name"), text: $replacement)
      Button(calendarText("nessie.save")) { run("/api/v1/comms/calendars/" + calendar.id, "PATCH", ["name": replacement]) }
        .disabled(!valid(replacement))
      Button(calendarText("nessie.cancel"), role: .cancel) {}
    }
    .confirmationDialog(calendarText("nessie.removeAsk", ["name": remove.map(calendarName) ?? ""]),
      isPresented: Binding(get: { remove != nil }, set: { if !$0 { remove = nil } }), titleVisibility: .visible, presenting: remove) { calendar in
      Button(calendarText("nessie.removeConfirm"), role: .destructive) { run("/api/v1/comms/calendars/" + calendar.id, "DELETE", nil) }
    }
    .task { await loadProjects() }
  }
  private func valid(_ name: String) -> Bool {
    (1...80).contains(name.trimmingCharacters(in: .whitespacesAndNewlines).count)
  }
  @MainActor private func loadProjects() async {
    do {
      projects = try await api.get("/api/v1/tasks/projects").items.filter { $0["archivedAt"] == .null }
      projectError = false
    } catch { projectError = true }
  }
  private func run(_ path: String, _ method: String, _ body: [String: Any]?, done: @escaping () -> Void = {}) {
    guard !busy else { return }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      do {
        try await api.get(path, method, body)
        guard api.isActive else { return }
        problem = nil
        done()
        changed()
      } catch { problem = error.localizedDescription }
    }
  }
}

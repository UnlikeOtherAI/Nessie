import NessieUI
import SwiftUI

/// The calendars kept in Nessie: each opens on the team's grid, and those the reader may change are renamed and
/// removed here. A new one is the team's or a project's.
struct ClientsCalendarManagement: View {
  let api: ChatAPI
  let calendars: [ChatValue]
  let hasProvider: Bool
  let focus: (ChatValue) -> Void
  let changed: () -> Void
  @State private var projects: [ChatValue] = []
  @State private var name = ""
  @State private var project = ""
  @State private var adding = false
  @State private var rename: ChatValue?
  @State private var replacement = ""
  @State private var remove: ChatValue?
  @State private var busy = false
  @State private var problem: String?

  var body: some View {
    NessieSection(calendarText("nessie.title")) {
      if !hasProvider, !calendars.contains(where: { $0["mine"].yes }) {
        NessieListRow(calendarText("nessie.keepOwn"), leading: .icon(.plus)) {
          run(PlanAPI.calendars, "POST", ["kind": "person"])
        }
      }
      ForEach(calendars, id: \.id, content: row)
      NessieListRow(calendarText("nessie.new"), leading: .icon(.plus)) { adding = true }
      if let problem { NessieErrorState(problem, layout: .inline) }
    }
    .disabled(busy)
    .nessieSheet(
      calendarText("nessie.new"), isPresented: $adding,
      confirm: NessieSheetAction(calendarText("nessie.create"), disabled: !valid(name), isLoading: busy, action: create)
    ) {
      NessieFormField(calendarText("nessie.name"), isRequired: true) {
        NessieTextField(calendarText("nessie.name"), text: $name)
      }
      .nessiePageMargin()
      NessieSection {
        PlanChoice(
          label: calendarText("nessie.for"), value: project, options: projects.map { NessieOption($0.id, $0.label) },
          none: calendarText("nessie.forTeam"), icon: .folder
        ) { project = $0 }
      }
      if let problem { NessieErrorState(problem, layout: .inline) }
    }
    .nessieSheet(
      calendarText("nessie.rename"),
      isPresented: Binding(get: { rename != nil }, set: { if !$0 { rename = nil } }),
      confirm: NessieSheetAction(calendarText("nessie.save"), disabled: !valid(replacement), isLoading: busy) {
        guard let rename else { return }
        run(path(rename), "PATCH", ["name": replacement.trimmingCharacters(in: .whitespacesAndNewlines)])
      }
    ) {
      NessieFormField(calendarText("nessie.name"), isRequired: true) {
        NessieTextField(calendarText("nessie.name"), text: $replacement)
      }
      .nessiePageMargin()
      if let problem { NessieErrorState(problem, layout: .inline) }
    }
    .nessieConfirm(
      calendarText("nessie.removeAsk", ["name": remove.map(planCalendarName) ?? ""]),
      isPresented: Binding(get: { remove != nil }, set: { if !$0 { remove = nil } }),
      confirmTitle: calendarText("nessie.removeConfirm"), cancelTitle: calendarText("nessie.cancel")
    ) {
      if let remove { run(path(remove), "DELETE", nil) }
    }
    .planTask(api) { projects = await openProjects() }
  }

  private func row(_ calendar: ChatValue) -> some View {
    HStack(spacing: NessieSpace.s0) {
      NessieListRow(planCalendarName(calendar), leading: .icon(.calendar), accessory: .chevron) { focus(calendar) }
      if calendar["canChange"].yes, calendar["kind"].text != "person" {
        NessieMenu(items: [
          NessieMenuItem(calendarText("nessie.rename"), icon: .pencil) {
            replacement = calendar.label
            rename = calendar
          },
          NessieMenuItem(calendarText("nessie.remove"), icon: .trash, destructive: true) { remove = calendar }
        ]) {
          NessieIcon(.ellipsis, role: .inkMuted)
            .frame(width: NessieSize.rowMinHeight, height: NessieSize.rowMinHeight)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(planCalendarName(calendar))
      }
    }
  }

  private func path(_ calendar: ChatValue) -> String { PlanAPI.calendars + "/" + ClientsLink.segment(calendar.id) }

  private func valid(_ name: String) -> Bool {
    (1...80).contains(name.trimmingCharacters(in: .whitespacesAndNewlines).count)
  }

  @MainActor private func openProjects() async -> [ChatValue] {
    ((try? await api.get("/api/v1/tasks/projects").items) ?? []).filter { $0["archivedAt"] == .null }
  }

  private func create() {
    let said = name.trimmingCharacters(in: .whitespacesAndNewlines)
    var body = ["name": said, "kind": project.isEmpty ? "team" : "project"]
    if !project.isEmpty { body["projectId"] = project }
    run(PlanAPI.calendars, "POST", body)
  }

  private func run(_ path: String, _ method: String, _ body: [String: Any]?) {
    guard !busy else { return }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      do {
        try await api.get(path, method, body)
        guard api.isActive else { return }
        problem = nil
        adding = false
        rename = nil
        name = ""
        changed()
      } catch { problem = calendarReason(error) }
    }
  }
}

import NessieUI
import SwiftUI

private let adminWorkSections = [
  "channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search",
]

private struct AdminSectionEntry: Identifiable {
  let id: String
  let name: String
}

private func adminSectionName(_ id: String) -> String {
  switch id {
  case "channels": return adminText("shell.navigation.channels")
  case "comms": return adminText("shell.navigation.comms")
  case "projects": return adminText("shell.navigation.projects")
  case "finance": return adminText("shell.navigation.finance")
  case "dev": return adminText("shell.navigation.dev")
  case "knowledge": return adminText("shell.navigation.knowledgeRail")
  case "admin": return adminText("shell.navigation.admin")
  default: return adminText("shell.navigation.search")
  }
}

/// The order of the person's sections and the projects they keep as shortcuts.
struct AdminAppearanceSections: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @StateObject var runner = AdminPersonalRunner()
  @State var adding = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settings.appearance.sections.description"))
      AdminPersonalLoad(
        key: "sections-\(runner.version)-\(parent.version)",
        failure: adminText("settings.appearance.sections.loadFailed"), load: read
      ) { data in
        content(data["me"]["user"]["preferences"], projects: data["projects"].items)
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func read() async throws -> ChatValue {
    let me = try await session.get("/api/auth/me")
    let projects = try await session.get("/api/v1/tasks/projects")
    return .object(["me": me, "projects": projects])
  }

  private func enabled(_ id: String) -> Bool {
    let allowed = session.viewer.allowedSections
    if allowed.isEmpty || id == "knowledge" || id == "channels" || id == "search" { return true }
    return allowed.contains(id)
  }

  private func entries(_ order: [String], projects: [ChatValue]) -> [AdminSectionEntry] {
    var known: [String: String] = [:]
    var natural: [String] = []
    for id in adminWorkSections where enabled(id) {
      known[id] = adminSectionName(id)
      natural.append(id)
    }
    if enabled("projects") {
      for project in projects where order.contains("project:" + project.id) {
        known["project:" + project.id] = project["name"].text
        natural.append("project:" + project.id)
      }
    }
    var result: [AdminSectionEntry] = []
    for id in order + natural {
      if let name = known.removeValue(forKey: id) { result.append(AdminSectionEntry(id: id, name: name)) }
    }
    return result
  }

  @ViewBuilder private func content(_ preferences: ChatValue, projects: [ChatValue]) -> some View {
    let order = preferences["navigationSections"][session.viewer.teamID].items.map(\.text)
    let rows = entries(order, projects: projects)
    let available = projects.filter { project in
      project["archivedAt"].text.isEmpty && !rows.contains { $0.id == "project:" + project.id }
    }
    NessieSection {
      ForEach(Array(rows.enumerated()), id: \.element.id) { index, entry in
        sectionRow(entry, index: index, rows: rows, order: order)
      }
    }
    if enabled("projects") {
      NessieButtonRow {
        NessieButton(adminText("settings.appearance.sections.addProject"), icon: .plus) { adding = true }
      }
      .nessiePageMargin()
      .nessieSelectSheet(
        adminText("settings.appearance.sections.searchProjects"), isPresented: $adding,
        options: available.map { NessieOption($0.id, $0["name"].text) },
        selection: Binding<String?>(get: { nil }, set: { chosen in
          if let chosen { add(chosen, rows: rows, order: order) }
        }),
        emptyTitle: adminText("settings.appearance.sections.noProjects"))
      if available.isEmpty {
        AdminPersonalHint(text: adminText("settings.appearance.sections.allProjectsAdded"))
      }
    }
  }

  private func sectionRow(
    _ entry: AdminSectionEntry, index: Int, rows: [AdminSectionEntry], order: [String]
  ) -> some View {
    let ids = rows.map(\.id)
    var items = [
      NessieMenuItem(
        id: "up", adminText("settings.appearance.sections.moveUp", ["name": entry.name]), icon: .arrowUp,
        disabled: index == 0
      ) { move(index, to: index - 1, ids: ids, order: order) },
      NessieMenuItem(
        id: "down", adminText("settings.appearance.sections.moveDown", ["name": entry.name]),
        icon: .arrowDown, disabled: index == ids.count - 1
      ) { move(index, to: index + 1, ids: ids, order: order) },
    ]
    if entry.id.hasPrefix("project:") {
      items.append(NessieMenuItem(
        id: "remove", adminText("settings.appearance.sections.remove", ["name": entry.name]), icon: .close,
        destructive: true
      ) { save(retained(ids, order: order).filter { $0 != entry.id }) })
    }
    return HStack {
      NessieListRow(entry.name)
      NessieMoreButton(items: items)
    }
  }

  /// Hidden rollout sections keep their saved places when the visible rows move.
  private func retained(_ ids: [String], order: [String]) -> [String] {
    (order.isEmpty ? ids : order).filter { !$0.hasPrefix("project:") || ids.contains($0) }
  }

  private func move(_ from: Int, to: Int, ids: [String], order: [String]) {
    guard ids.indices.contains(from), ids.indices.contains(to) else { return }
    var next = ids
    let moved = next.remove(at: from)
    next.insert(moved, at: to)
    var remaining = next
    var full = retained(ids, order: order)
    for id in ids where !full.contains(id) { full.append(id) }
    let merged = full.map { id in
      ids.contains(id) && !remaining.isEmpty ? remaining.removeFirst() : id
    }
    save(merged + remaining)
  }

  private func add(_ projectID: String, rows: [AdminSectionEntry], order: [String]) {
    var next = retained(rows.map(\.id), order: order)
    let id = "project:" + projectID
    if !next.contains(id) { next.append(id) }
    save(next)
  }

  private func save(_ next: [String]) {
    runner.run("order", failure: adminText("settings.appearance.sections.saveFailed")) {
      try await session.patch(
        "/api/auth/me/navigation-sections", ["teamId": session.viewer.teamID, "order": next])
      session.refreshSession()
    }
  }
}

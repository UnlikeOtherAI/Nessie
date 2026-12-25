import NessieUI
import SwiftUI

/// Localized text from `Projects.xcstrings` with `{{placeholder}}` substitution.
func projectsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Projects")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

func projectsCount(_ key: String, _ count: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  return projectsText(key + "_" + form, ["count": String(count)])
}

func projectsDetails(_ parts: String?...) -> String {
  parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
}

func projectsStatusTone(_ status: String) -> NessieTone {
  switch status {
  case "done", "completed", "verified", "active": return .success
  case "in_progress", "working", "review": return .info
  case "blocked", "critical", "high", "urgent", "refused": return .danger
  case "waiting", "medium", "planned": return .warning
  default: return .neutral
  }
}

func projectsStatusLabel(_ status: String) -> String {
  let key = "task.status." + status
  let text = projectsText(key)
  return text == key ? status.replacingOccurrences(of: "_", with: " ").capitalized : text
}

func projectsPriorityLabel(_ priority: String) -> String {
  let key = "task.priority." + priority
  let text = projectsText(key)
  return text == key ? priority.capitalized : text
}

func projectsBoardName(_ board: ChatValue) -> String {
  let key = board["systemNameKey"].text
  if !key.isEmpty {
    let direct = projectsText("boardNames." + key)
    if direct != "boardNames." + key { return direct }
    let prefixed = projectsText("boardNames.board." + key)
    if prefixed != "boardNames.board." + key { return prefixed }
  }
  return board["name"].text
}

func projectsColumnName(_ column: ChatValue) -> String {
  let key = column["systemNameKey"].text
  if !key.isEmpty {
    let direct = projectsText("boardNames." + key)
    if direct != "boardNames." + key { return direct }
    let prefixed = projectsText("boardNames.column." + key)
    if prefixed != "boardNames.column." + key { return prefixed }
  }
  return column["name"].text
}

func projectsShareAccessLabel(_ access: String) -> String {
  let key = "boardSharing." + (access.isEmpty ? "read" : access)
  let text = projectsText(key)
  return text == key ? access.capitalized : text
}

/// Top tab strip shared across a project's sections (`Overview`, `Board`, `Backlog`, `Insights`, `Docs`,
/// `Dashboards`, `Settings`) so switching sections inside a project stays one tap away on phone and iPad.
struct ProjectSectionTabs: View {
  let projectID: String
  let active: ProjectsSection
  let navigate: (String) -> Void

  private var selection: Binding<ProjectsSection> {
    Binding(
      get: { active },
      set: { next in
        guard next != active else { return }
        switch next {
        case .overview: navigate(ProjectsRoute.project(projectID))
        case .board: navigate(ProjectsRoute.project(projectID, tab: "board"))
        case .backlog: navigate(ProjectsRoute.project(projectID, tab: "backlog"))
        case .insights: navigate(ProjectsRoute.project(projectID, tab: "insights"))
        case .docs: navigate(ProjectsRoute.project(projectID, tab: "docs"))
        case .dashboards: navigate(ProjectsRoute.project(projectID, tab: "dashboards"))
        case .settings: navigate(ProjectsRoute.project(projectID, tab: "settings"))
        default: break
        }
      })
  }

  var body: some View {
    NessieTabStrip(selection: selection, tabs: [
      NessieTab(.overview, projectsText("shell.projectSections.overview")),
      NessieTab(.board, projectsText("navigation.tileLabels.board")),
      NessieTab(.backlog, projectsText("navigation.tileLabels.backlog")),
      NessieTab(.insights, projectsText("navigation.tileLabels.insights")),
      NessieTab(.docs, projectsText("navigation.tileLabels.docs")),
      NessieTab(.dashboards, projectsText("navigation.tileLabels.dashboards")),
      NessieTab(.settings, projectsText("navigation.tileLabels.settings"))
    ])
  }
}

/// Shared async read controller for Projects screens with team/grant scoping and manual refresh.
/// The server says this person may no longer read it, so what is on screen goes.
func projectsAccessLost(_ error: Error) -> Bool {
  [403, 404, 410].contains((error as? ChatFailure)?.status ?? 0)
}

@MainActor
final class ProjectsReadModel: ObservableObject {
  @Published var phase: NessieLoadPhase<ChatValue> = .loading
  @Published var isRefreshing = false

  func load(
    api: ChatAPI,
    path: String,
    envelope: Bool = false,
    errorKey: String = "directory.error",
    forceNetwork: Bool = true
  ) async {
    var hadData: Bool
    if case .loaded = phase {
      hadData = true
    } else if let seeded = envelope ? api.cachedPage(path) : api.cachedGet(path) {
      phase = .loaded(seeded)
      hadData = true
    } else {
      hadData = false
    }
    if hadData { isRefreshing = true } else { phase = .loading }
    defer { isRefreshing = false }
    do {
      let value = envelope
        ? try await api.page(path, forceNetwork: forceNetwork)
        : try await api.get(path, forceNetwork: forceNetwork)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(value)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if !hadData || projectsAccessLost(error) {
        phase = .failed(projectsText(errorKey))
      }
    }
  }
}

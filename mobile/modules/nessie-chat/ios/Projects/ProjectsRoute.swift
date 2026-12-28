import Foundation

/// One Projects screen. Raw values match `NATIVE_PROJECTS_SECTIONS` in `packages/screen-bar/src/projects.ts`.
enum ProjectsSection: String {
  case menu
  case directory
  case sharedBoard
  case securityProject
  case securityFinding
  case overview
  case board
  case backlog
  case insights
  case docs
  case tables
  case dashboards
  case dashboard
  case architecture
  case architectureFinding
  case settings
  case boardSettings
  case knowledge
  case search
  case news
  case feedback
  case browserWindow
}

/// A Projects address the app draws natively: which screen owns it, and its parsed parts.
struct ProjectsRoute: Equatable {
  let section: ProjectsSection
  let path: String
  let parts: [String]
  let query: [String: String]

  init?(path: String) {
    guard path.hasPrefix("/"), !ChatPath.pathname(path).contains("//"), !path.contains("#") else { return nil }
    let parts = ChatPath.parts(path)
    guard !parts.contains(where: { part in
      guard let value = part.removingPercentEncoding else { return true }
      return value == "." || value == ".." || value.contains("\\") || value.contains(where: { $0.isNewline })
    }), let section = Self.section(of: parts) else { return nil }
    var query: [String: String] = [:]
    for item in URLComponents(string: path)?.queryItems ?? [] {
      guard query[item.name] == nil else { return nil }
      query[item.name] = item.value ?? ""
    }
    guard Self.draws(section, query) else { return nil }
    self.section = section
    self.path = path
    self.parts = parts
    self.query = query
  }

  func value(_ index: Int) -> String {
    guard parts.indices.contains(index) else { return "" }
    return parts[index].removingPercentEncoding ?? parts[index]
  }

  var projectID: String { value(1) }

  var defaultTitle: String {
    switch section {
    case .menu: return projectsText("shell.navigation.projects")
    case .directory: return projectsText("directory.title")
    case .sharedBoard: return projectsText("boardSharing.received")
    case .securityProject, .securityFinding: return projectsText("deepTest.title")
    case .overview: return projectsText("shell.projectSections.overview")
    case .board: return projectsText("navigation.tileLabels.board")
    case .backlog: return projectsText("navigation.tileLabels.backlog")
    case .insights: return projectsText("navigation.tileLabels.insights")
    case .docs: return projectsText("navigation.tileLabels.docs")
    case .tables: return projectsText("tables.list.label")
    case .dashboards: return projectsText("navigation.tileLabels.dashboards")
    case .dashboard: return projectsText("dashboards.title")
    case .architecture, .architectureFinding: return projectsText("navigation.tileLabels.architecture")
    case .settings: return projectsText("navigation.tileLabels.settings")
    case .boardSettings: return projectsText("boardSettings.title")
    case .knowledge: return projectsText("navigation.tileLabels.docs")
    case .search: return projectsText("search.title")
    case .news: return projectsText("announcements.newsTitle")
    case .feedback: return projectsText("feedback.title")
    case .browserWindow: return L("Browser")
    }
  }

  static func project(_ projectID: String, tab: String = "") -> String {
    let base = "/projects/" + ClientsLink.segment(projectID)
    return tab.isEmpty ? base : base + "/" + tab
  }

  static func boardSettings(_ projectID: String, _ boardID: String, tab: String = "") -> String {
    let base = "/projects/" + ClientsLink.segment(projectID) + "/boards/" + ClientsLink.segment(boardID) + "/settings"
    return tab.isEmpty ? base : base + "?tab=" + tab
  }

  static func dashboard(_ projectID: String, _ dashboardID: String) -> String {
    "/projects/" + ClientsLink.segment(projectID) + "/dashboards/" + ClientsLink.segment(dashboardID)
  }

  static func security(_ projectID: String) -> String {
    "/projects/security/" + ClientsLink.segment(projectID)
  }

  /// The one review page of a project: its own section, or the security project that is nothing else.
  static func review(_ projectID: String, security isSecurity: Bool) -> String {
    isSecurity ? security(projectID) : project(projectID, tab: "architecture")
  }

  static func reviewFinding(_ projectID: String, _ findingID: String, security isSecurity: Bool) -> String {
    review(projectID, security: isSecurity) + "/findings/" + ClientsLink.segment(findingID)
  }

  static func sharedBoard(_ shareID: String) -> String {
    "/projects/shared-boards/" + ClientsLink.segment(shareID)
  }

  private static let reservedRoots: Set<String> = ["directory", "security", "shared-boards"]

  private static func section(of parts: [String]) -> ProjectsSection? {
    if parts == ["search"] { return .search }
    if parts == ["news"] { return .news }
    if parts == ["feedback"] { return .feedback }
    if parts.first == "browser-window" {
      return parts.count == 2 && UUID(uuidString: parts[1]) != nil ? .browserWindow : nil
    }
    if parts.first == "knowledge-base" { return knowledgeSection(of: parts) }
    // A dashboard opened from a conversation is the same page as inside its project.
    if parts.count == 6, parts[0] == "channels", parts[2] == "threads", parts[4] == "dashboards" {
      return .dashboard
    }
    if parts.first == "documents" { return parts.count == 3 ? .knowledge : nil }
    guard parts.first == "projects" else { return nil }
    if parts.count == 1 { return .menu }
    return projectSection(of: parts)
  }

  private static func knowledgeSection(of parts: [String]) -> ProjectsSection? {
    if parts.count == 1 { return .knowledge }
    switch parts[1] {
    case "latest", "shared-with-me": return parts.count == 2 ? .knowledge : nil
    case "agents": return parts.count <= 3 || (parts.count >= 5 && parts[3] == "items") ? .knowledge : nil
    case "spaces": return parts.count == 3 || (parts.count >= 5 && parts[3] == "items") ? .knowledge : nil
    case "views", "pages": return parts.count == 3 ? .knowledge : nil
    case "tables": return parts.count <= 3 || (parts.count == 5 && parts[3] == "rows") ? .knowledge : nil
    default: return nil
    }
  }

  private static func projectSection(of parts: [String]) -> ProjectsSection? {
    let second = parts[1]
    if second == "directory" { return parts.count == 2 ? .directory : nil }
    if second == "shared-boards" { return parts.count == 3 ? .sharedBoard : nil }
    if second == "security" {
      if parts.count == 3 { return .securityProject }
      if parts.count == 5, parts[3] == "findings" { return .securityFinding }
      return nil
    }
    guard !reservedRoots.contains(second) else { return nil }
    if parts.count == 2 { return .overview }
    return projectSubSection(of: parts)
  }

  private static func projectSubSection(of parts: [String]) -> ProjectsSection? {
    switch parts[2] {
    case "board": return parts.count == 3 ? .board : nil
    case "backlog": return parts.count == 3 ? .backlog : nil
    case "insights": return parts.count == 3 ? .insights : nil
    case "settings": return parts.count == 3 ? .settings : nil
    case "architecture":
      if parts.count == 3 { return .architecture }
      return parts.count == 5 && parts[3] == "findings" ? .architectureFinding : nil
    case "dashboards":
      if parts.count == 3 { return .dashboards }
      if parts.count == 4 { return .dashboard }
      return isDesigner(parts) ? .dashboard : nil
    case "boards":
      return parts.count == 5 && parts[4] == "settings" ? .boardSettings : nil
    case "docs":
      return docsSection(of: parts)
    default:
      return nil
    }
  }

  /// `/dashboards/:id/designer`, and one reply or tool of its conversation.
  private static func isDesigner(_ parts: [String]) -> Bool {
    guard parts.count >= 5, parts[4] == "designer" else { return false }
    return parts.count == 5 || (parts.count == 7 && (parts[5] == "replies" || parts[5] == "tools"))
  }

  private static func docsSection(of parts: [String]) -> ProjectsSection? {
    if parts.count == 3 { return .docs }
    if parts[3] == "tables" {
      if parts.count == 4 || parts.count == 5 { return .tables }
      return parts.count == 7 && parts[5] == "rows" ? .tables : nil
    }
    if parts[3] == "spaces" && parts.count >= 5 { return .docs }
    if parts[3] == "folder" && parts.count == 5 { return .docs }
    return parts.count == 4 ? .docs : nil
  }

  /// A review page's tab, the review it shows, and what its list of findings shows.
  private static let reviewQuery: Set<String> = ["tab", "review", "show", "severity", "track", "by", "in", "q"]

  private static let allowedQueries: [ProjectsSection: Set<String>] = [
    .menu: [],
    .directory: ["page", "cursor", "direction", "limit"],
    .sharedBoard: ["task"],
    .securityProject: reviewQuery,
    .securityFinding: [],
    .overview: ["board", "task"],
    .board: ["board", "task", "view", "assignee", "type", "archived"],
    .backlog: ["board", "task"],
    .insights: ["board"],
    .docs: [
      "spaceId", "pageId", "view", "sort", "folder", "versionId", "draftRevision", "wfPackage", "wfFile"
    ],
    .tables: ["view", "sort", "page", "into", "document", "upload", "sheet", "headings", "import", "create"],
    .dashboards: [],
    .dashboard: [],
    .architecture: reviewQuery,
    .architectureFinding: [],
    .settings: ["section", "create", "source", "connect"],
    .boardSettings: ["tab", "source", "connect"],
    .knowledge: [
      "spaceId", "pageId", "view", "sort", "folder", "research",
      "into", "document", "upload", "sheet", "headings", "import", "create", "versionId", "draftRevision",
      "wfPackage", "wfFile"
    ],
    .search: ["query", "mode"],
    .news: ["tab"],
    .feedback: [],
    .browserWindow: []
  ]

  private static func draws(_ section: ProjectsSection, _ query: [String: String]) -> Bool {
    guard !query.isEmpty else { return true }
    let allowed = allowedQueries[section] ?? []
    guard query.keys.allSatisfy({ allowed.contains($0) }) else { return false }
    if section == .settings, let sec = query["section"],
      !["general", "people", "boards", "fields", "computers", "verification", "sources"].contains(sec) {
      return false
    }
    if section == .boardSettings, let tab = query["tab"],
      !["general", "columns", "watchers", "labels", "types", "sources", "sharing"].contains(tab) {
      return false
    }
    if section == .board, let view = query["view"], !(TicketBoardAddress.views + ["board", "compact"]).contains(view) {
      return false
    }
    return true
  }
}

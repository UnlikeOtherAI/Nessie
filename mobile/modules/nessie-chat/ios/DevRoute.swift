import Foundation

/// One Dev screen. The names and addresses match `NATIVE_DEV_SECTIONS` in
/// `admin/src/navigation/native-dev-routes.ts`.
enum DevSection: String {
  /// `/dev/work`, and `/dev` beside a list column (an iPad), where the root is the Work page.
  /// On a phone the root is the menu the app core publishes, drawn by `MenuColumnView` like every other section's.
  case work
  /// `/dev/work/:taskId`
  case ticket
  /// `/dev/work/:taskId/sessions/:sessionId`
  case sessionLog
  /// `/dev/machines`
  case machines
  /// `/dev/computers/:machineId?view=availability`
  case machine
  /// `/dev/:executorId/:threadId?source=local-t3`
  case t3Session
  case session
  case build
  case failingCI
  case models
  case fleetDashboard
  case deepTest
  case deepAgreement
  /// `/dev/deeptest/example` and `/dev/deeptest/example/findings/:findingId`
  case deepExample
}

/// A Dev address the app draws: which screen owns it, and the address taken apart.
struct DevRoute: Equatable {
  let section: DevSection
  /// The full address, query included.
  let path: String
  /// Path segments without the leading slash and without the query.
  let parts: [String]
  /// The query, first value per name.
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

  /// The segment at `index` with its percent-encoding removed, or "" when the address is shorter.
  func value(_ index: Int) -> String {
    guard parts.indices.contains(index) else { return "" }
    return parts[index].removingPercentEncoding ?? parts[index]
  }

  /// What the bar says before the screen has read anything.
  var defaultTitle: String {
    switch section {
    case .work: return devText("work.title")
    case .ticket: return devText("ticket.title")
    case .sessionLog: return devText("log.title")
    case .machines: return devText("machines.title")
    case .machine: return devText("machines.columns.machine")
    case .t3Session: return devText("t3Session.defaultTitle")
    case .session: return devText("chat.title")
    case .build: return devText("build.name")
    case .failingCI: return devText("dashboard.ci")
    case .models: return devText("modelPreferences.title")
    case .fleetDashboard: return devText("builderella.title")
    case .deepTest: return devText("nav.deepTest")
    case .deepAgreement: return devText("deepTest.agreement.title")
    case .deepExample: return deepText("welcome.example.title")
    }
  }

  static func ticket(_ taskID: String) -> String { "/dev/work/" + ClientsLink.segment(taskID) }

  static func sessionLog(_ taskID: String, _ sessionID: String) -> String {
    ticket(taskID) + "/sessions/" + ClientsLink.segment(sessionID)
  }

  /// A computer opens on the requested tab.
  static func machine(_ machineID: String, view: String = "availability") -> String {
    "/dev/computers/" + ClientsLink.segment(machineID) + "?view=" + view
  }

  private static let patterns: [(section: DevSection, parts: [Substring])] = {
    let routes: [(DevSection, String)] = [
      // The page sends the root as a screen only where the list has a column of its own.
      (.work, "/dev"),
      (.work, "/dev/work"),
      (.ticket, "/dev/work/:task"),
      (.sessionLog, "/dev/work/:task/sessions/:session"),
      (.machines, "/dev/machines"),
      (.machine, "/dev/computers/:machine"),
      (.t3Session, "/dev/t3/:machine/:session"),
      (.build, "/dev/builds/:buildId"),
      (.failingCI, "/dev/failing-ci"),
      (.models, "/dev/model-preferences"),
      (.deepTest, "/dev/deeptest"),
      (.deepAgreement, "/dev/deeptest/agreement"),
      (.deepExample, "/dev/deeptest/example"),
      (.deepExample, "/dev/deeptest/example/findings/:finding"),
      (.fleetDashboard, "/dev/builderella"),
      (.session, "/dev/:machine/:session")
    ]
    return routes.map { ($0.0, $0.1.split(separator: "/")) }
  }()

  private static func section(of parts: [String]) -> DevSection? {
    if parts.count == 3 {
      if ["t3", "machines"].contains(parts[1]) { return nil }
      if parts[1] == "deeptest", !["agreement", "example"].contains(parts[2]) { return nil }
    }
    return patterns.first { pattern in
      parts.count == pattern.parts.count && zip(pattern.parts, parts).allSatisfy {
        $0.hasPrefix(":") || $0 == $1
      }
    }?.section
  }

  /// Whether the app draws this screen for this query. Mirrors `nativeDevQueryAllowed`.
  private static func draws(_ section: DevSection, _ query: [String: String]) -> Bool {
    let view = query["view"]
    let source = query["source"]
    if section == .fleetDashboard {
      if query.isEmpty { return true }
      guard query.count == 1, let id = query["fleet"], id.count == 36, id.hasPrefix("flt_") else { return false }
      return id.dropFirst(4).allSatisfy { "0123456789abcdef".contains($0) }
    }
    // The access banner deep-links to the identity check; the screen reads which part to open.
    if section == .deepTest {
      if query.isEmpty { return true }
      return query.count == 1 && query["access"] == "identity"
    }
    guard query.keys.allSatisfy({ $0 == "view" || $0 == "source" }) else { return false }
    if section == .session {
      return view == nil && (source == nil || ["codex", "claude", "terminal", "local-t3"].contains(source ?? ""))
    }
    if let source, !["all", "t3", "codex", "claude"].contains(source)
      || !(section == .work || (section == .machine && view == "sessions")) { return false }
    switch section {
    case .work: return view == nil || view == "open" || view == "done"
    case .machines: return view == nil || view == "capacity" || view == "monitor" || view == "builds"
    case .machine: return view == nil || view == "monitor" || view == "sessions" || view == "availability"
    default: return query.isEmpty
    }
  }
}

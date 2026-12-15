import Foundation

/// One Dev screen the app draws natively. The raw values are the wire names the shell
/// advertises to the page (`window.__nessieNativeShell.nativeDev`) and must match
/// `NATIVE_DEV_SECTIONS` in `admin/src/navigation/native-dev-routes.ts`.
enum DevSection: String, CaseIterable {
  /// `/dev/work`, and `/dev` beside a list column (an iPad), where the root is the Work page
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

  static var nativeSections: [String] { allCases.map(\.rawValue) }
}

/// A Dev address the app draws: which screen owns it, and the address taken apart.
///
/// The Machines pages keep tabs the app does not draw (live load, a computer's own
/// sessions). Those are the same address with another `view`, and stay on the web.
struct DevRoute: Equatable {
  let section: DevSection
  /// The full address as the page navigated to it, query included.
  let path: String
  /// Path segments without the leading slash and without the query.
  let parts: [String]
  /// The query, first value per name.
  let query: [String: String]

  init?(path: String) {
    guard path.hasPrefix("/"), !ChatPath.pathname(path).contains("//"), !path.contains("#") else { return nil }
    let parts = ChatPath.parts(path)
    guard let section = Self.section(of: parts) else { return nil }
    var query: [String: String] = [:]
    for item in URLComponents(string: path)?.queryItems ?? [] where query[item.name] == nil {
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
    case .t3Session: return "T3 Session"
    }
  }

  static func ticket(_ taskID: String) -> String { "/dev/work/" + ClientsLink.segment(taskID) }

  static func sessionLog(_ taskID: String, _ sessionID: String) -> String {
    ticket(taskID) + "/sessions/" + ClientsLink.segment(sessionID)
  }

  /// A computer's page on one of its tabs. Only `availability` is drawn by the app.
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
      (.t3Session, "/dev/:executor/:thread"),
    ]
    return routes.map { ($0.0, $0.1.split(separator: "/")) }
  }()

  private static func section(of parts: [String]) -> DevSection? {
    patterns.first { pattern in
      parts.count == pattern.parts.count && zip(pattern.parts, parts).allSatisfy {
        $0.hasPrefix(":") || $0 == $1
      }
    }?.section
  }

  /// Whether the app draws this screen for this query. Mirrors `nativeDevQueryAllowed`.
  private static func draws(_ section: DevSection, _ query: [String: String]) -> Bool {
    let view = query["view"]
    let onlyView = query.keys.allSatisfy { $0 == "view" }
    switch section {
    case .work: return onlyView && (view == nil || view == "open" || view == "done")
    case .ticket, .sessionLog: return query.isEmpty
    case .machines: return onlyView && (view == nil || view == "capacity")
    case .machine: return onlyView && view == "availability"
    case .t3Session: return query.count == 1 && query["source"] == "local-t3"
    }
  }
}

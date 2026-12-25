import Foundation

/// How a session's coding agent is named. The toast for a session that starts waiting is the app's
/// own, on every screen (mobile/src/core/services/session-watch.ts).
enum DevSessionNotice {
  /// The coding agents the built-in bridge runs, as a person names them.
  static func program(_ agent: String) -> String {
    switch agent {
    case "claude": return "Claude Code"
    case "codex": return "Codex"
    case "terminal": return "Terminal"
    default: return agent.isEmpty ? "T3" : agent
    }
  }
}

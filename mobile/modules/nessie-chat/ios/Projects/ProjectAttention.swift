import Foundation
import OSLog

/// The assigned work and new knowledge waiting in each project, from the alerts summary.
func projectsAttention(_ summary: ChatValue) -> [String: Int] {
  var waiting: [String: Int] = [:]
  for section in ["assignedWork", "knowledge"] {
    guard case .object(let projects) = summary[section]["projects"] else { continue }
    for (projectID, count) in projects {
      if case .number(let number) = count { waiting[projectID, default: 0] += Int(number) }
    }
  }
  return waiting
}

/// The two halves of a project's badge, and the surface whose arrival clears each.
enum ProjectsAttentionKind: String {
  case assignedWork = "task_assigned"
  case knowledge = "knowledge_published"

  var section: String { self == .knowledge ? "knowledge" : "assignedWork" }
}

/// A board or a document on screen has been shown, so the project's badge for it goes. The server takes
/// the alerts that exist as it starts, so one raised meanwhile stays unread.
@MainActor
func projectsClearAttention(api: ChatAPI, projectID: String, kind: ProjectsAttentionKind) async {
  do {
    let summary = try await api.get("/api/v1/messaging/alerts/summary", forceNetwork: true)
    guard summary[kind.section]["versions"][projectID] != .null else { return }
    _ = try await api.page("/api/v1/messaging/alerts/read", "POST", [
      "surface": ["kind": kind.rawValue, "projectId": projectID]
    ])
  } catch {
    // The badge stays; the next read of the surface asks again.
    ProjectWriter.log.notice("Project alerts were not marked read: \(error.localizedDescription, privacy: .public)")
  }
}

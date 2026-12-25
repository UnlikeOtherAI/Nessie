import NessieUI
import OSLog
import SwiftUI

/// The one way project settings and the backlog send a change: it says how it went and has the page read again.
@MainActor
final class ProjectWriter: ObservableObject {
  let api: ChatAPI
  let projectID: String

  @Published var busy = false
  @Published var toast: NessieToast?
  @Published var revision = 0

  static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  init(api: ChatAPI, projectID: String) {
    self.api = api
    self.projectID = projectID
  }

  var path: String { "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) }

  /// `refusal` words a machine code the server answered with; `failure` is said otherwise.
  @discardableResult
  func change(
    _ failure: String, refusal: (ChatFailure) -> String? = { _ in nil }, _ work: () async throws -> Void
  ) async -> Bool {
    guard !busy else { return false }
    busy = true
    defer { busy = false }
    do {
      try await work()
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
      return true
    } catch let refused as ChatFailure {
      Self.log.notice("A project change was refused: \(refused.localizedDescription, privacy: .public)")
      toast = NessieToast(refusal(refused) ?? failure)
    } catch {
      Self.log.notice("A project change failed: \(error.localizedDescription, privacy: .public)")
      toast = NessieToast(failure)
    }
    return false
  }

  /// A read a section draws by itself; nil is a failure the section says, or a screen already left.
  func read(_ path: String) async -> ChatValue? {
    do {
      let value = try await api.get(path, forceNetwork: true)
      return !Task.isCancelled && api.isActive ? value : nil
    } catch {
      Self.log.notice("Project settings were not read: \(error.localizedDescription, privacy: .public)")
      return nil
    }
  }
}

/// A refused save on General or People, in the web's words.
func projectChangeRefusal(_ failure: ChatFailure) -> String? {
  switch failure.code {
  case "TEAM_NAME_MANAGED_BY_SSO": return projectsText("projectSettings.changeRefusal.teamNameManaged")
  case "TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO":
    return projectsText("projectSettings.changeRefusal.membershipManaged")
  case "PROJECT_NOT_FOUND": return projectsText("projectSettings.unavailable")
  default: return nil
  }
}

import NessieUI
import OSLog
import SwiftUI

/// One board as its settings screen holds it: the reads every tab shares and the one way a change is
/// sent. A tab that reads its own list keys that read on `revision`.
@MainActor
final class BoardSettingsStore: ObservableObject {
  struct Loaded {
    let board: ChatValue
    /// The project's boards that are not archived.
    let boards: [ChatValue]
    let canModify: Bool
    /// A guest sees no sharing tab, by the server's standing for the session.
    let guest: Bool
    var archived: Bool { !board["archivedAt"].text.isEmpty }
    var managed: Bool { !board["managedSourceId"].text.isEmpty }
  }

  let api: ChatAPI
  let projectID: String
  let boardID: String

  @Published var phase: NessieLoadPhase<Loaded> = .loading
  @Published var busy = false
  @Published var toast: NessieToast?
  @Published var revision = 0

  static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  init(api: ChatAPI, projectID: String, boardID: String) {
    self.api = api
    self.projectID = projectID
    self.boardID = boardID
  }

  var projectPath: String { "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) }
  var boardPath: String { projectPath + "/boards/" + ClientsLink.segment(boardID) }

  func load() async {
    if held == nil, let seeded = cached() { phase = .loaded(seeded) }
    do {
      let me = try await api.get("/api/auth/me")
      let entry = try await api.get(projectPath, forceNetwork: true)
      let boards = try await api.get(projectPath + "/boards", forceNetwork: true).items
      var board = boards.first { $0.id == boardID }
      if board == nil {
        board = try await api.get(projectPath + "/boards?archived=true", forceNetwork: true).items
          .first { $0.id == boardID }
      }
      guard !Task.isCancelled, api.isActive else { return }
      guard let board else {
        phase = .failed(projectsText("boardSettings.missing"))
        return
      }
      phase = .loaded(loaded(entry: entry, board: board, boards: boards, me: me))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      Self.log.notice("Board settings were not read: \(error.localizedDescription, privacy: .public)")
      if held == nil || projectsAccessLost(error) { phase = .failed(projectsText("boardSettings.loadError")) }
    }
  }

  private var held: Loaded? {
    if case .loaded(let read) = phase { return read }
    return nil
  }

  private func cached() -> Loaded? {
    guard let me = api.cachedGet("/api/auth/me"), let entry = api.cachedGet(projectPath),
      let boards = api.cachedGet(projectPath + "/boards")?.items,
      let board = boards.first(where: { $0.id == boardID })
    else { return nil }
    return loaded(entry: entry, board: board, boards: boards, me: me)
  }

  private func loaded(entry: ChatValue, board: ChatValue, boards: [ChatValue], me: ChatValue) -> Loaded {
    let project = entry["project"] != .null ? entry["project"] : entry
    let canModify = project["viewerCanWrite"].yes || entry["access"].text == "full"
    let guest = me["context"]["standing"].text == "guest"
    return Loaded(board: board, boards: boards, canModify: canModify, guest: guest)
  }

  /// Sends one change, says how it went and reads the board again. `refusal` words a machine code the
  /// server answered with; `failure` is what is said otherwise.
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
      Self.log.notice("A board change was refused: \(refused.localizedDescription, privacy: .public)")
      toast = NessieToast(refusal(refused) ?? failure)
    } catch {
      Self.log.notice("A board change failed: \(error.localizedDescription, privacy: .public)")
      toast = NessieToast(failure)
    }
    return false
  }
}

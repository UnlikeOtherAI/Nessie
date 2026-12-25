import Foundation
import NessieUI
import OSLog

/// Reads one Linear source's board setup, holds the edits and saves them.
@MainActor
final class LinearBoardsModel: ObservableObject {
  struct Destinations {
    let boards: [ChatValue]
    let canModify: Bool
  }

  @Published var phase: NessieLoadPhase<Bool> = .loading
  @Published var draft = LinearDraft.empty
  @Published var projects: [ChatValue] = []
  @Published var destinations: [String: Destinations] = [:]
  @Published var unread: Set<String> = []
  @Published var configured = false
  @Published var saving = false
  @Published var error: String?

  private let store: BoardSettingsStore
  let sourceID: String
  private let projectID: String
  private var setup = ChatValue.null
  private var saved: LinearBody?
  private var pending: Task<Void, Never>?

  init(store: BoardSettingsStore, sourceID: String, projectID: String) {
    self.store = store
    self.sourceID = sourceID
    self.projectID = projectID
  }

  private var api: ChatAPI { store.api }

  private static func projectPath(_ id: String) -> String {
    "/api/v1/tasks/projects/" + ClientsLink.segment(id)
  }

  private var path: String {
    Self.projectPath(projectID) + "/sources/" + ClientsLink.segment(sourceID) + "/linear-boards"
  }

  private func drafted() -> LinearDraft {
    LinearDraft(
      setup: setup, projectID: projectID, aggregateName: projectsText("linearBoards.all"),
      fallbackName: projectsText("linearBoards.general"))
  }

  /// The setup is taken once; a later save refetches what surrounds it and leaves the person's edits alone.
  func load() async {
    guard setup == .null else { return }
    phase = .loading
    do {
      let read = try await api.get(path, forceNetwork: true)
      let listed: [ChatValue]
      do {
        listed = try await api.get("/api/v1/tasks/projects", forceNetwork: true).items
      } catch {
        ProjectWriter.log.notice("Linear destinations: \(error.localizedDescription, privacy: .public)")
        phase = .failed(projectsText("linearBoards.projectsError"))
        return
      }
      guard !Task.isCancelled, api.isActive else { return }
      setup = read
      projects = listed
      configured = read["configuration"] != .null
      draft = drafted()
      saved = configured ? draft.body : nil
      phase = .loaded(true)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("Linear setup was not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("linearBoards.loadError"))
    }
  }

  /// The boards of one destination project and whether the person may change it.
  func readDestination(_ id: String, again: Bool = false) async {
    guard !id.isEmpty, again || destinations[id] == nil else { return }
    do {
      let entry = try await api.get(Self.projectPath(id), forceNetwork: true)
      let boards = try await api.get(Self.projectPath(id) + "/boards", forceNetwork: true).items
      guard api.isActive else { return }
      let project = entry["project"] != .null ? entry["project"] : entry
      destinations[id] = Destinations(
        boards: boards, canModify: project["viewerCanWrite"].yes || entry["access"].text == "full")
      unread.remove(id)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("Boards were not read: \(error.localizedDescription, privacy: .public)")
      unread.insert(id)
    }
  }

  /// A pick is saved at once; a typed board name once typing rests. The first setup waits for its button.
  func apply(_ next: LinearDraft, typed: Bool = false) {
    draft = next
    guard configured, next.isReady else { return }
    error = nil
    pending?.cancel()
    pending = Task {
      if typed {
        do { try await Task.sleep(nanoseconds: 1_200_000_000) } catch { return }
      }
      Task { await flush() }
    }
  }

  func flush() async {
    guard !saving else { return }
    saving = true
    defer { saving = false }
    while draft.isReady, draft.body != saved {
      let sent = draft.body
      do {
        let config = try await api.get(path, "PUT", sent.json)
        guard api.isActive else { return }
        let unchanged = draft.body == sent
        draft = draft.adopting(sent, config)
        saved = unchanged ? draft.body : sent
        configured = true
        store.toast = NessieToast(projectsText("boardSettings.saved"))
        await reread()
      } catch {
        ProjectWriter.log.notice("Linear setup was refused: \(error.localizedDescription, privacy: .public)")
        self.error = Self.refusal(error)
        // A refused change puts the stored routes back; a refused first setup keeps the choices to correct.
        if configured {
          draft = drafted()
          saved = draft.body
        }
        return
      }
    }
  }

  private func reread() async {
    do {
      setup = try await api.get(path, forceNetwork: true)
    } catch {
      ProjectWriter.log.notice("Linear setup was not reread: \(error.localizedDescription, privacy: .public)")
    }
    for id in Array(destinations.keys) { await readDestination(id, again: true) }
    store.revision += 1
  }

  private static let refusals = [
    "LINEAR_DESTINATION_NATIVE_DEFAULT": "nativeDefault",
    "LINEAR_DESTINATION_HAS_NATIVE_TICKETS": "nativeTickets",
    "LINEAR_DESTINATION_CHANGED": "changed", "LINEAR_SOURCE_CHANGED_RETRY": "changed",
    "LINEAR_PROJECT_NOT_ACTIVE": "inactive", "LINEAR_PUBLICATION_PENDING": "publicationPending",
    "LINEAR_DESTINATION_FORBIDDEN": "permission", "LINEAR_OWNER_ACCESS_REVOKED": "permission"
  ]

  private static func refusal(_ error: Error) -> String {
    if let code = (error as? ChatFailure)?.code, let key = refusals[code] {
      return projectsText("linearBoards.errors." + key)
    }
    return projectsText("linearBoards.saveError")
  }
}

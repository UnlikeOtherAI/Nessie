import Foundation
import NessieUI
import Observation
import SwiftUI

/// Cached Outbox list state shared across list and detail within one session scope.
/// Survives `ChatAPI` re-binding on Back so returning from detail never wipes the list
/// or flashes a full-screen reload.
@MainActor @Observable final class ReachOutboxQueueStore {
  var criteriaKey = ""
  var rows: [ChatValue] = []
  var summary = ChatValue.null
  var cursor = ""
  /// The server stops at 500; the list says so instead of looking complete.
  var truncated = false
  /// Whom the last message went to, for the next one to say.
  var justSent = ""
  var loaded = false
  var busy = false
  var error = ""
  private var latestRead = UUID()
  private var activeCriteria: [String: String] = [:]

  func matches(_ criteria: [String: String]) -> Bool {
    loaded && criteriaKey == reachURL(reachBox, criteria)
  }

  func count(for view: String) -> Int? {
    guard summary["counts"] != .null else { return nil }
    return summary["counts"][view].count
  }

  func load(_ api: ChatAPI, criteria: [String: String], more: Bool = false, silent: Bool = false) async {
    let targetKey = reachURL(reachBox, criteria)
    if more && (busy || targetKey != criteriaKey) { return }
    let grant = ClientsGrant(api)
    let read = UUID()
    latestRead = read
    let switching = targetKey != criteriaKey
    if switching {
      criteriaKey = targetKey
      activeCriteria = criteria
      cursor = ""
      if !silent {
        rows = []
        loaded = false
        error = ""
      }
    }
    if !silent { busy = true }
    defer { if latestRead == read { busy = false } }
    do {
      var filter = criteria
      if more { filter["cursor"] = cursor }
      async let list = api.get(reachURL("/api/v1/comms/outbox/items", filter))
      async let counts = api.get(reachURL("/api/v1/comms/outbox/summary", ["mine": criteria["mine"] ?? ""]))
      let (page, info) = try await (list, counts)
      guard latestRead == read, !Task.isCancelled, ClientsGrant(api) == grant, api.isActive else { return }
      let incoming = page["items"].items
      let nextRows = more
        ? rows + incoming.filter { row in !rows.contains { $0.id == row.id } }
        : incoming
      withAnimation(.nessie()) {
        if nextRows != rows { rows = nextRows }
        summary = info
      }
      cursor = page["nextCursor"].text
      truncated = page["truncated"].yes
      loaded = true
      error = ""
    } catch {
      guard latestRead == read, !Task.isCancelled, ClientsGrant(api) == grant else { return }
      if !loaded || ReachOutboxEdit.denied(error) {
        rows = []
        summary = .null
        cursor = ""
        loaded = false
      }
      self.error = reachOutboxRefusal(error, reachText("b.queue.unavailable"))
    }
  }

  func markSeen(_ id: String, contentVersion: Int) {
    guard let index = rows.firstIndex(where: { $0.id == id }) else { return }
    var object = rows[index].reachObject
    let currentVersion = max(1, object["contentVersion"]?.count ?? 1)
    guard currentVersion <= contentVersion, object["seen"] != .flag(true) else { return }
    object["seen"] = .flag(true)
    withAnimation(.nessie()) {
      rows[index] = .object(object)
    }
  }

  func applyUpdatedItem(_ updated: ChatValue, criteria: [String: String]) {
    guard !updated.id.isEmpty, criteriaKey == reachURL(reachBox, criteria) else { return }
    let matchesView = itemMatches(updated, criteria: criteria)
    if let index = rows.firstIndex(where: { $0.id == updated.id }) {
      withAnimation(.nessie()) {
        if matchesView {
          rows[index] = updated
        } else {
          rows.remove(at: index)
        }
      }
    }
  }

  func removeItem(_ id: String) {
    guard let index = rows.firstIndex(where: { $0.id == id }) else { return }
    withAnimation(.nessie()) {
      rows.remove(at: index)
    }
  }

  private func itemMatches(_ item: ChatValue, criteria: [String: String]) -> Bool {
    let status = item["status"].text
    let effectiveView = status == "sending" ? "sent" : status
    if let view = criteria["view"], !view.isEmpty, effectiveView != view { return false }
    if criteria["unsent"] == "true", !["to_review", "scheduled", "with_agent"].contains(status) { return false }
    if let lifecycle = criteria["lifecycle"], !lifecycle.isEmpty {
      if status == "skipped" || item["lifecycle"].text != lifecycle { return false }
    }
    if let req = criteria["request"], !req.isEmpty, item["requestId"].text != req { return false }
    return true
  }
}

/// Child pages share ChatDrafts only inside the same user, organisation, team and credential generation.
@MainActor @Observable final class ReachOutboxSession {
  private static let scopes = NSMapTable<ChatDrafts, ReachOutboxSession>.weakToStrongObjects()
  static func scoped(_ api: ChatAPI) -> ReachOutboxSession {
    if let existing = scopes.object(forKey: api.drafts) { return existing }
    let session = ReachOutboxSession()
    scopes.setObject(session, forKey: api.drafts)
    return session
  }

  let queue = ReachOutboxQueueStore()
  private var edits: [String: ReachOutboxEdit] = [:]
  private var queuePath = ""
  private var order: [String] = []
  func hasUnsavedEdit(_ id: String) -> Bool {
    edits[id]?.blocksQueue == true
  }

  func edit(_ id: String) -> ReachOutboxEdit {
    if let existing = edits[id] { return existing }
    let edit = ReachOutboxEdit()
    edits[id] = edit
    return edit
  }
  func remember(_ ids: [String], criteria: [String: String]) {
    queuePath = reachURL(reachBox, criteria)
    order = ids
  }
  func resolveDoorway(_ api: ChatAPI, criteria: [String: String], revalidate: Bool) async {
    let path = reachURL(reachBox, criteria)
    guard revalidate || queuePath != path else { return }
    if revalidate && queuePath == path { queuePath = ""; order = [] }
    let original = queuePath
    let grant = ClientsGrant(api)
    if let page = try? await api.get(reachURL("/api/v1/comms/outbox/items", criteria)), !Task.isCancelled,
       queuePath == original, grant == ClientsGrant(api), api.isActive {
      remember(page["items"].items.map(\.id), criteria: criteria)
    }
  }
  func adjacent(_ id: String, criteria: [String: String]) -> String? {
    guard queuePath == reachURL(reachBox, criteria) else { return nil }
    guard let index = order.firstIndex(of: id) else { return order.first }
    order.remove(at: index)
    return index < order.count ? order[index] : order.last
  }
}

@MainActor @Observable final class ReachOutboxEdit {
  var item = ChatValue.null
  var draft: [String: ChatValue] = [:]
  var conflict: [String: ChatValue]?
  var date = Date().addingTimeInterval(3600)
  var seededDate = false
  private var session = UUID()
  private var lastWrite = Date()
  private var pending: Task<ChatValue, Error>?
  private var retryMessage: [String: ChatValue]?
  private var retryRevision = -1
  private var key = UUID()
  private var generation = UUID()
  var dirty: Bool { ReachOutboxWrite.settled(draft, on: item) != ReachOutboxWrite.settled([:], on: item) }
  var blocksQueue: Bool { pending != nil || dirty || conflict != nil }
  /// The agent's own words differ from what stands here now.
  var editedByPerson: Bool { item["agentMessage"].reachObject.contains { draft[$0.key] != $0.value } }

  func clear() {
    generation = UUID()
    pending?.cancel(); pending = nil
    item = .null; draft = [:]; conflict = nil; seededDate = false; date = Date().addingTimeInterval(3600)
    retryMessage = nil; retryRevision = -1; session = UUID()
  }
  func accept(_ latest: ChatValue) {
    // A read can overtake the answer to our own save, whose words would then look like another person's.
    guard pending == nil else { return }
    guard !latest["canChange"].yes || latest["revision"].count >= item["revision"].count else { return }
    let words = latest["message"].reachObject
    if !latest["canChange"].yes {
      if item["canChange"].yes { clear() }
      draft = words
    } else if dirty && latest["revision"] != item["revision"] {
      let same = ReachOutboxWrite.settled(draft, on: latest) == ReachOutboxWrite.settled([:], on: latest)
      // A save whose answer never came can be what stands there now.
      let ours = latest["status"].text == "to_review" && retryRevision == item["revision"].count
        && retryMessage.map { ReachOutboxWrite(original: item, submitted: $0).acknowledged(by: latest) } == true
      if !same && !ours && (words != item["message"].reachObject || latest["status"].text != "to_review") {
        conflict = draft; draft = words
      }
    } else if !dirty && (draft.isEmpty || latest["message"] != item["message"]) { draft = words }
    item = latest
    if !seededDate {
      seededDate = true
      if let time = reachDate(latest["suggestedSendAt"].text), time > Date() { date = time }
    }
  }
  static func denied(_ error: Error) -> Bool {
    guard let status = (error as? ChatFailure)?.status else { return false }
    return [401, 403, 404].contains(status)
  }
  func reapply() {
    guard let conflict, item["canChange"].yes, item["status"].text == "to_review" else { return }
    draft = conflict
    self.conflict = nil
    retryMessage = nil
    session = UUID()
  }
  static func payload(_ draft: [String: ChatValue]) -> [String: Any] {
    draft.reduce(into: [:]) { values, entry in
      switch entry.value {
      case .string(let text): values[entry.key] = text
      case .flag(let flag): values[entry.key] = flag
      default: break
      }
    }
  }
  @discardableResult func flush(_ api: ChatAPI, path: String) async throws -> ChatValue {
    while let pending { _ = try await pending.value }
    guard dirty && conflict == nil && item["canChange"].yes && item["status"].text == "to_review" else { return item }
    let words = draft, revision = item["revision"].count, owner = generation
    let grant = ClientsGrant(api)
    let write = ReachOutboxWrite(original: item, submitted: words)
    if retryMessage != words || retryRevision != revision {
      // One sitting is one version in the revision history, however often it saves itself.
      if Date().timeIntervalSince(lastWrite) > 300 { session = UUID() }
      key = UUID(); retryMessage = words; retryRevision = revision; lastWrite = Date()
    }
    let input: [String: Any] = ["expectedRevision": revision, "message": Self.payload(words),
      "editSession": session.uuidString, "idempotencyKey": key.uuidString]
    let task = Task {
      defer { if generation == owner { pending = nil } }
      do {
        let latest: ChatValue
        do { latest = try await api.get(path, "PATCH", input) } catch {
          // An answer that never came is asked for once more, with the same key, before anyone hears of it.
          guard (error as? ChatFailure)?.refusedDefinitively != true else { throw error }
          try await Task.sleep(for: .seconds(2))
          latest = try await api.get(path, "PATCH", input)
        }
        guard generation == owner && api.isActive else { throw CancellationError() }
        let result = try write.reconcile(latest, current: item, draft: draft, conflict: conflict)
        if !result.item["canChange"].yes { clear() }
        item = result.item
        draft = result.draft
        conflict = result.conflict
        return result.item
      } catch {
        if generation == owner && ClientsGrant(api) == grant && Self.denied(error) { clear() }
        throw error
      }
    }
    pending = task
    return try await task.value
  }
}

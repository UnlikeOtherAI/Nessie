import Foundation

/// What was typed to one session and not sent, and a send whose outcome is not known. Never a request's answer.
/// Ported from admin/src/facades/executors/t3-session/composer-draft.ts.
struct DevSessionDraft: Codable, Equatable {
  struct Attempt: Codable, Equatable {
    let id: String
    let kind: String
    var message: String?
    var received = false

    var body: [String: Any] {
      var body: [String: Any] = ["id": id, "kind": kind]
      if let message { body["message"] = message }
      return body
    }
  }

  var text = ""
  var attempt: Attempt?

  /// Nothing to keep. A draft holding a detected credential is never stored.
  var isEmpty: Bool {
    (text.isEmpty && attempt == nil) || !ChatSecretScan.detect(text).isEmpty
      || !ChatSecretScan.detect(attempt?.message ?? "").isEmpty
  }
}

/// One file per session on the person's own shelf, so it goes when their account leaves the device.
struct DevSessionDraftStore {
  private static let queue = DispatchQueue(label: "works.nessie.chat.coding-drafts", qos: .utility)
  private let file: URL
  private let user: String

  init(api: ChatAPI, machine: String, session: String) {
    let key = [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, "coding", machine, session]
    user = api.userID
    file = PersonStore.item(PersonStore.digest(key.joined(separator: "|")) + ".json", on: .messages, user: user)
  }

  func read() -> DevSessionDraft {
    Self.queue.sync {
      guard let data = try? Data(contentsOf: file),
        let stored = try? JSONDecoder().decode(DevSessionDraft.self, from: data), !stored.isEmpty
      else { return DevSessionDraft() }
      return stored
    }
  }

  func save(_ draft: DevSessionDraft) {
    Self.queue.async { try? put(draft) }
  }

  /// Returns once the draft is on the device; a send waits for this.
  func keep(_ draft: DevSessionDraft) throws {
    try Self.queue.sync { try put(draft) }
  }

  private func put(_ draft: DevSessionDraft) throws {
    if draft.isEmpty {
      if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
      return
    }
    try PersonStore.open(file.deletingLastPathComponent(), user: user)
    try JSONEncoder().encode(draft).write(to: file, options: [.atomic, .completeFileProtection])
  }
}

/// What one session screen holds between reads of the session.
@MainActor @Observable final class DevSessionModel {
  let composer = DevSessionAction()
  var draft = DevSessionDraft() {
    didSet { if draft != oldValue { store?.save(draft) } }
  }
  private(set) var saveFailed = false
  var answered: [String: DevLocalAnswer] = [:]
  /// The ids of sent messages the transcript shows as received.
  var delivered: Set<String> = []
  var showsEarlier = false
  @ObservationIgnored var refresh: () -> Void = {}
  @ObservationIgnored private var store: DevSessionDraftStore?
  @ObservationIgnored private var cards: [String: DevSessionAction] = [:]

  /// The answer to one request is tracked on its own, so it survives the card leaving the list.
  func card(_ id: String) -> DevSessionAction {
    if let action = cards[id] { return action }
    let action = DevSessionAction()
    cards[id] = action
    return action
  }

  /// Brings back what was left, and follows a send from before the screen was left.
  func open(_ store: DevSessionDraftStore) {
    guard self.store == nil else { return }
    let kept = store.read()
    self.store = store
    draft = kept
    guard let attempt = kept.attempt else { return }
    bind()
    composer.recover(attempt.body, received: attempt.received)
  }

  /// Sends a message or an interrupt. The command is on the device before it leaves, so a reload retries that one
  /// and never makes a second.
  func send(_ kind: String, _ api: ChatAPI, _ base: String) {
    var attempt = DevSessionDraft.Attempt(id: UUID().uuidString.lowercased(), kind: kind)
    if kind != "interrupt" { attempt.message = draft.text }
    saveFailed = false
    draft.attempt = attempt
    do {
      try store?.keep(draft)
    } catch {
      draft.attempt = nil
      saveFailed = true
      return
    }
    bind()
    composer.submit(api, base, attempt.body)
  }

  /// Declines the waiting approval with what was typed. An answer is never kept on the device.
  func decline(_ request: String, _ api: ChatAPI, _ base: String) {
    saveFailed = false
    answered[request] = .decision("decline")
    composer.onReceived = { self.draft = DevSessionDraft() }
    composer.onRefused = {
      self.answered[request] = .refused
      self.refresh()
    }
    composer.submit(api, base, [
      "id": UUID().uuidString.lowercased(), "kind": "answer",
      "answer": ["decision": "decline", "feedback": draft.text, "requestId": request]
    ])
  }

  /// The computer has finished with the command: the words stay, the command goes.
  func settled() {
    let done = composer.state == "accepted" || composer.state == "failed"
    if done && draft.attempt?.id == composer.settledID { draft.attempt = nil }
  }

  private func bind() {
    composer.onReceived = {
      var next = self.draft
      if next.attempt?.kind != "interrupt" { next.text = "" }
      next.attempt?.received = true
      self.draft = next
    }
    composer.onRefused = {
      if self.draft.attempt?.id == self.composer.submittedID { self.draft.attempt = nil }
      self.refresh()
    }
  }
}

import Foundation
import Observation

struct ChatDraftScope: Equatable {
  let endpoint: URL
  let generation: String
  let user: String
  let organization: String
  let team: String
}

/// One composer's unsent state. Edits are written to the device a moment after they stop, and a send that has
/// started is written at once (`flush`), so a relaunch finds the words, the uploaded files and any send whose
/// outcome was never confirmed. While `attempt` is set the words and files are fixed: only a retry may change it.
@Observable final class ChatComposerDraft {
  var text = "" {
    didSet {
      if text != oldValue {
        conversationKey = nil
        devDispatch = nil
        changed()
      }
    }
  }
  private(set) var conversationKey: UUID?
  private(set) var devDispatch: DevMessageDispatch?
  var alsoSend = false { didSet { if alsoSend != oldValue { changed() } } }
  var attachments: [ChatDraftFile] = [] { didSet { if attachments != oldValue { changed() } } }
  /// Agents picked from the `@` list, by id. Only an agent still named in the text is addressed.
  var agents: [String: String] = [:] { didSet { if agents != oldValue { changed() } } }
  /// People picked from the `@` list, by id.
  var people: [String: String] = [:] { didSet { if people != oldValue { changed() } } }
  var attempt: ChatSendAttempt? { didSet { if attempt != oldValue { changed() } } }
  var sending = false
  /// Raised by the transcript's row for an unconfirmed send; the composer answers by sending the same attempt again.
  var retryRequested = 0
  /// Uploads and removals in flight; nothing is sent while any are.
  var busyFiles = 0
  var attachmentBusy: Bool { busyFiles > 0 }
  var hasContent: Bool { !text.isEmpty || !attachments.isEmpty || attempt != nil }
  var locked: Bool { attempt != nil }
  private(set) var address = ChatMessageAddress()

  func changeAddress(_ change: (inout ChatMessageAddress) -> Void) {
    guard !locked, !sending, !attachmentBusy else { return }
    change(&address)
    changed()
  }

  /// A room lookup never sends the message. Until it returns a destination there is no post to retry.
  @discardableResult
  func releaseUnsentOpening(_ id: String) -> Bool {
    guard address.count > 0, let saved = attempt, saved.clientMessageId == id, saved.requested == false,
          saved.targetThreadId == nil, !saved.sourcePosted else { return false }
    attempt = nil
    return true
  }

  @ObservationIgnored private var persist: ((ChatStoredDraft) -> Bool)?
  @ObservationIgnored private var pending: DispatchWorkItem?
  @ObservationIgnored private var restoring = false

  var stored: ChatStoredDraft {
    ChatStoredDraft(text: text, alsoSend: alsoSend, attachments: attachments, agents: agents, people: people,
      attempt: attempt, conversationKey: conversationKey, address: address.count == 0 ? nil : address,
      devDispatch: devDispatch)
  }

  /// Attaches the draft to its file and fills it with what that file holds.
  func restore(from store: ChatDraftStore, destination: String) {
    restoring = true
    if let saved = store.read(destination) {
      text = saved.text
      alsoSend = saved.alsoSend
      attachments = saved.attachments
      agents = saved.agents
      people = saved.people
      attempt = saved.attempt
      conversationKey = saved.conversationKey
      address = saved.address ?? ChatMessageAddress()
      if let attempt { releaseUnsentOpening(attempt.clientMessageId) }
      devDispatch = saved.devDispatch
    }
    restoring = false
    persist = { store.write(destination, $0) }
  }

  private func changed() {
    guard !restoring, persist != nil else { return }
    pending?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.flush() }
    pending = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: work)
  }

  /// Writes the draft now. A send calls this before its request so the attempt outlives the process.
  func flush() { _ = checkpoint() }

  private func checkpoint() -> Bool {
    pending?.cancel()
    pending = nil
    return persist?(stored) ?? false
  }

  /// Each destination keeps its own submission key until the text changes
  /// or the send is confirmed. A retry after relaunch reuses the saved key.
  func beginSubmission(dispatch: DevMessageDispatch? = nil) throws -> UUID {
    let key = conversationKey ?? UUID()
    conversationKey = key
    if devDispatch == nil { devDispatch = dispatch }
    // A failed checkpoint leaves the key in memory. A retry must persist it
    // before the first request, even if the text is unchanged.
    guard checkpoint() else { throw CocoaError(.fileWriteUnknown) }
    return key
  }

  /// A sent or discarded draft: nothing is left of it on the device.
  func clear() {
    restoring = true
    text = ""
    alsoSend = false
    attachments.removeAll()
    agents.removeAll()
    people.removeAll()
    attempt = nil
    conversationKey = nil
    address = ChatMessageAddress()
    devDispatch = nil
    restoring = false
    flush()
  }

  /// The route owner left: keep what is stored and stop writing.
  func release() {
    flush()
    persist = nil
  }
}

/// Drafts follow a person, a team and a server: each destination keeps its own, in memory while its route is
/// open and on the device after that (`ChatDraftStore`).
final class ChatDrafts {
  private struct Destination: Hashable {
    let channel: String
    let thread: String?
    let replyRoot: String?
    var key: String { [channel, thread ?? "-", replyRoot ?? "-"].joined(separator: "/") }
  }

  let scope: ChatDraftScope
  private let store: ChatDraftStore
  private var entries: [Destination: ChatComposerDraft] = [:]

  init(scope: ChatDraftScope) {
    self.scope = scope
    store = ChatDraftStore(scope: scope)
  }

  func composer(channel: String, thread: String? = nil, replyRoot: String? = nil) -> ChatComposerDraft {
    let destination = Destination(channel: channel, thread: thread, replyRoot: replyRoot)
    if let existing = entries[destination] { return existing }
    let draft = ChatComposerDraft()
    draft.restore(from: store, destination: destination.key)
    entries[destination] = draft
    return draft
  }

  /// The session ended or moved to another team: what is stored stays, scoped to its own person and team.
  func clear() {
    entries.values.forEach { $0.release() }
    entries.removeAll()
  }
}

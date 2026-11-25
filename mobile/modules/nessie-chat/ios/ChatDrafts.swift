import Foundation
import Observation

struct ChatDraftScope: Equatable {
  let endpoint: URL
  let generation: String
  let user: String
  let organization: String
  let team: String
}

@Observable final class ChatComposerDraft {
  var text = "" {
    didSet { if text != oldValue { messageKey = UUID() } }
  }
  var alsoSend = false {
    didSet { if alsoSend != oldValue { messageKey = UUID() } }
  }
  var attachments: [ChatValue] = [] {
    didSet { if attachments != oldValue { messageKey = UUID() } }
  }
  var mentions: [String: String] = [:] {
    didSet { if mentions != oldValue { messageKey = UUID() } }
  }
  private(set) var messageKey = UUID()
  var sending = false
  var attachmentBusy = false
  var hasContent: Bool { !text.isEmpty || !attachments.isEmpty }

  func clear() {
    text = ""
    alsoSend = false
    attachments.removeAll()
    mentions.removeAll()
    messageKey = UUID()
  }
}

/// Drafts survive route owners within one admitted session and stay in memory.
final class ChatDrafts {
  private struct Destination: Hashable {
    let channel: String
    let thread: String?
    let replyRoot: String?
  }

  let scope: ChatDraftScope
  private var entries: [Destination: ChatComposerDraft] = [:]

  init(scope: ChatDraftScope) { self.scope = scope }

  func composer(channel: String, thread: String? = nil, replyRoot: String? = nil)
    -> ChatComposerDraft
  {
    let destination = Destination(channel: channel, thread: thread, replyRoot: replyRoot)
    if let existing = entries[destination] { return existing }
    let draft = ChatComposerDraft()
    entries[destination] = draft
    return draft
  }

  func hasDraft(channel: String, thread: String?, replyRoot: String?) -> Bool {
    entries[Destination(channel: channel, thread: thread, replyRoot: replyRoot)]?.hasContent == true
  }

  func clear() {
    entries.values.forEach { $0.clear() }
    entries.removeAll()
  }
}

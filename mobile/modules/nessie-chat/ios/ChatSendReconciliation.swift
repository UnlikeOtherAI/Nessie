import Foundation

/// Uploads and audience checks belong to one visit, even if the same draft is reopened.
/// An attempt already handed to the server belongs to the draft and keeps its retry key.
struct ChatComposerVisit {
  private(set) var id: UUID?

  mutating func enter() {
    if id == nil { id = UUID() }
  }

  mutating func leave() { id = nil }

  func accepts(_ original: UUID, hasAttempt: Bool = false) -> Bool {
    id == original && !hasAttempt
  }
}

/// The source post of a send that has direct copies was accepted, and has since been edited or deleted.
/// Sending the original words to the people outside the room would no longer be what the room shows.
struct ChatSourceChanged: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

/// What an answer (or the lack of one) says about a send, decided the way the web composer decides it
/// (`settleComposerSendAttempt`).
enum ChatSendSettlement: Equatable {
  /// The server said no and nothing earlier could have been accepted: no message exists, so the draft unlocks
  /// and the next send takes a new key.
  case unlock(String)
  /// The outcome is not known. The attempt stays, with the same key and the same audience; `notice` is a
  /// refusal the person can act on, when the server gave one.
  case keep(notice: String?)
}

enum ChatSendReconciliation {
  /// A refusal settles a send only when this was the first request that could have reached the server. A 4xx
  /// answer to a retry does not show that the original request failed: it can have been accepted, and the
  /// retry then refused for a reason that came later (a sign-in, a membership, a work thread that closed).
  /// Once the source post is known, only its direct copies are outstanding and nothing unlocks.
  static func settlement(_ failure: Error, mayHaveBeenAccepted: Bool, sourcePosted: Bool) -> ChatSendSettlement {
    let refusal = failure as? ChatFailure
    if !mayHaveBeenAccepted, !sourcePosted, let refusal, refusal.refusedDefinitively {
      return .unlock(refusal.message)
    }
    if let changed = failure as? ChatSourceChanged { return .keep(notice: changed.message) }
    if let refusal, let status = refusal.status, status == 401 || status == 403 {
      return .keep(notice: refusal.message)
    }
    return .keep(notice: nil)
  }

  /// The request of an attempt, built from the attempt alone: a retry repeats it exactly, with the same key, the
  /// same files, the same agents and the same audience, whatever the draft or the directory says by then.
  static func requestBody(_ attempt: ChatSendAttempt) -> [String: Any] {
    var body: [String: Any] = ["content": attempt.content, "clientMessageId": attempt.clientMessageId]
    if !attempt.attachmentIds.isEmpty { body["attachmentIds"] = attempt.attachmentIds }
    let mentions =
      attempt.agentIds.map { ["type": "agent", "agentId": $0] }
      + (attempt.presenceMentions ?? []).map {
        ["type": "agent", "agentId": $0.agentId, "principalUserId": $0.principalUserId]
      }
    if !mentions.isEmpty { body["agentMentions"] = mentions }
    if attempt.explicitGoalIntent { body["explicitGoalIntent"] = true }
    if let ids = attempt.channelMentionUserIds { body["channelMentionUserIds"] = ids }
    if let root = attempt.rootMessageId {
      body["rootMessageId"] = root
      body["alsoSendToChannel"] = attempt.alsoSendToChannel
    }
    if attempt.requiresConfirmation { body["requiresConfirmation"] = true }
    if let client = attempt.nativeBrowserClientId { body["nativeBrowserClientId"] = client }
    if let device = attempt.kelpieDeviceId { body["kelpieDeviceId"] = device }
    if let design = attempt.designContext { body["wireframeContext"] = design.body }
    return body
  }

  // MARK: The row a send holds in the transcript

  enum PendingState: Equatable { case sending, unconfirmed }

  struct PendingRow: Equatable {
    let id: String
    let content: String
    let state: PendingState
  }

  /// The row that stands for a send until its request is acknowledged or its own visible row arrives.
  /// The attempt survives a relaunch with the same key. A file-only send shows its files after the refetch.
  static func pendingRow(
    attempt: ChatSendAttempt?, sending: Bool, transcript: [ChatValue], userID: String
  ) -> PendingRow? {
    guard let attempt, !attempt.sourcePosted, !attempt.content.isEmpty else { return nil }
    // Older servers omit the key. Keep the pending row until the request is acknowledged in that case.
    let arrived = transcript.contains { row in
      row["clientMessageId"].text == attempt.clientMessageId
        && row["role"].text == "user" && row["deletedAt"] == .null && !row["restricted"].yes
        && (row["userId"].text == userID || row["author"].id == userID)
    }
    guard !arrived else { return nil }
    return PendingRow(id: attempt.clientMessageId, content: attempt.content, state: sending ? .sending : .unconfirmed)
  }
}

/// What a ticket's work thread says about writing in it, read from `GET /api/v1/tasks/threads/:id/ticket-work`
/// (docs/standards/ticket-work.md → "The work thread"). Someone who cannot edit the ticket's board gets no
/// message box; a board editor whose message would wake nobody keeps it and is told first.
struct ChatTicketWorkGate: Equatable {
  enum Notice: Equatable { case readOnly, workEnded, notFollowed, triggerDisabled, configInvalid }
  let taskTitle: String
  let projectID: String
  let taskID: String
  let viewerCanPost: Bool
  let notice: Notice?

  /// Nil for an ordinary thread (the route answers with no data) or an answer that cannot be read.
  init?(_ value: ChatValue) {
    guard !value["taskId"].text.isEmpty, UUID(uuidString: value["projectId"].text) != nil,
      value["viewerCanPost"] != .null
    else { return nil }
    let canPost = value["viewerCanPost"].yes
    let outcome: Notice?
    switch value["messageOutcome"].text {
    case "work_ended": outcome = .workEnded
    case "not_followed": outcome = .notFollowed
    case "trigger_disabled": outcome = .triggerDisabled
    case "config_invalid": outcome = .configInvalid
    default: outcome = nil
    }
    taskTitle = value["taskTitle"].text
    projectID = value["projectId"].text
    taskID = value["taskId"].text
    viewerCanPost = canPost
    notice = canPost ? outcome : .readOnly
  }

  /// The ticket on its board, the doorway the notice points at.
  var ticketPath: String {
    var allowed = CharacterSet.urlQueryAllowed
    allowed.remove(charactersIn: "&=+#")
    return "/projects/" + projectID + "/board?task=" + (taskID.addingPercentEncoding(withAllowedCharacters: allowed) ?? taskID)
  }
}

/// What a surface lets the message box offer (`composer-policy.ts`). The work interface offers everything; a
/// family team's chats get a plain box: mention, emoji, files and voice, with no `#` room mention, research,
/// goal, run on a computer or browser, and `@` offers the person's own assistant and the helpers a parent
/// allowed, never the app's work agents.
struct ChatComposerPolicy: Equatable {
  var plain = false
  /// Research, computers and browsers are sections a guest of the team does not have.
  var workTools = true

  static let work = ChatComposerPolicy()

  /// The session's team interface comes with `GET /api/auth/me` (`context.teamInterface`); anything but
  /// `family`, an older answer included, is the work interface.
  static func forSession(_ me: ChatValue) -> ChatComposerPolicy {
    ChatComposerPolicy(
      plain: me["context"]["teamInterface"].text == "family",
      workTools: me["context"]["standing"].text != "guest")
  }

  /// Whether the `@` list offers this agent (`offersAgent` on the web).
  func offers(agent: ChatValue) -> Bool {
    guard plain else { return true }
    return agent["agentKind"].text == "personal_assistant" || agent["systemManaged"] != .flag(true)
  }
}

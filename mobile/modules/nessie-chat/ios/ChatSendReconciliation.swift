import Foundation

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
    if let device = attempt.kelpieDeviceId { body["kelpieDeviceId"] = device }
    return body
  }

  // MARK: The row a send holds in the transcript

  enum PendingState: Equatable { case sending, unconfirmed }

  struct PendingRow: Equatable {
    let id: String
    let content: String
    let state: PendingState
  }

  /// The row that stands for a send until the server's own row arrives. It is drawn from the attempt itself, so
  /// a relaunch shows the same row for the same key. Nothing is drawn once the source post is acknowledged
  /// (the transcript owns it then), for a send with no words (its files arrive with the refetch), or once a
  /// row of the person's own with the same words, made since the attempt began, is in the transcript.
  static func pendingRow(
    attempt: ChatSendAttempt?, sending: Bool, transcript: [ChatValue], userID: String
  ) -> PendingRow? {
    guard let attempt, !attempt.sourcePosted, !attempt.content.isEmpty,
      !arrived(attempt, in: transcript, userID: userID)
    else { return nil }
    return PendingRow(id: attempt.clientMessageId, content: attempt.content, state: sending ? .sending : .unconfirmed)
  }

  /// The server does not return a message's retry key, so the row is matched by who wrote it, what it says and
  /// when. The window opens a little before the attempt began so a clock a few seconds off cannot hide a
  /// message that did arrive.
  static func arrived(_ attempt: ChatSendAttempt, in transcript: [ChatValue], userID: String) -> Bool {
    let opened = attempt.startedAt.flatMap(date).map { $0.addingTimeInterval(-clockSlack) }
    return transcript.contains { row in
      guard row["role"].text == "user", row["deletedAt"] == .null, row["content"].text == attempt.content,
        row["userId"].text == userID || row["author"].id == userID
      else { return false }
      guard let opened else { return true }
      return date(row["createdAt"].text).map { $0 >= opened } ?? true
    }
  }

  static let clockSlack: TimeInterval = 30

  static func stamp(_ moment: Date = Date()) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: moment)
  }

  static func date(_ text: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let found = fractional.date(from: text) { return found }
    return ISO8601DateFormatter().date(from: text)
  }
}

/// What a ticket's work thread says about writing in it, read from `GET /api/threads/:id/ticket-work`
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

  static let work = ChatComposerPolicy()

  /// The session's team interface comes with `GET /api/auth/me` (`context.teamInterface`); anything but
  /// `family`, an older answer included, is the work interface.
  static func forSession(_ me: ChatValue) -> ChatComposerPolicy {
    ChatComposerPolicy(plain: me["context"]["teamInterface"].text == "family")
  }

  /// Whether the `@` list offers this agent (`offersAgent` on the web).
  func offers(agent: ChatValue) -> Bool {
    guard plain else { return true }
    return agent["agentKind"].text == "personal_assistant" || agent["systemManaged"] != .flag(true)
  }
}

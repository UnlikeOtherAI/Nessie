import Foundation

struct ConversationMove {
  /// No message text, URLs or persisted drafts carry a move result. This key belongs to one
  /// admitted person, not to the source page, which may retire before the destination appears.
  struct Arrival: Hashable {
    let user: String
    let team: String
    let generation: String
    let channel: String
    let thread: String
  }

  struct Kept: Equatable {
    let from: String
    let items: [ChatValue]

    var description: String {
      items.map { item in
        let name = item["name"].text
        let label = name.isEmpty ? ConversationRules.sourceLabel(item["kind"].text) ?? L("Trigger") : name
        let reason = item["reason"].text == "skip_when_empty"
          ? L("Stays in the old conversation. It posts only when that conversation has something new.")
          : L("Already posts here.")
        return label + " — " + reason
      }.joined(separator: "\n")
    }
  }

  struct Destination: Equatable {
    let thread: String
    let kept: Kept?
  }

  enum Status: Equatable {
    case pending
    case failed(String)
    case refused(String)
    case moved(Destination)
  }

  let origin: DirectConversation
  let requestID: String
  var status: Status = .pending

  init(_ origin: DirectConversation) {
    self.origin = origin
    requestID = UUID().uuidString
  }

  var busy: Bool {
    switch status {
    case .pending, .moved: true
    case .failed, .refused: false
    }
  }

  static func press(_ current: Self?, eligible: DirectConversation?) -> Self? {
    guard current?.busy != true else { return nil }
    if var current, case .failed = current.status {
      current.status = .pending
      return current
    }
    guard let eligible, eligible.offersMove else { return nil }
    return Self(eligible)
  }

  /// A completed move can wait under a pushed screen. It belongs to the conversation
  /// where it was pressed even after the server removes the source from that record.
  func destination(channel: String, thread: String, agent: String, visible: Bool) -> Destination? {
    guard visible, channel == origin.channel, thread == origin.thread, agent == origin.agent,
      case .moved(let answer) = status else { return nil }
    return answer
  }

  mutating func transportRetired() {
    if case .pending = status { status = .failed(L("We couldn’t confirm whether the updates moved.")) }
  }

  mutating func answer(_ result: ChatValue) {
    let target = result["threadId"].text
    guard result["channelId"].text == origin.channel, result["agentId"].text == origin.agent,
      result["threadId"].isUUID, target != origin.thread,
      case .flag = result["repeated"], case .array(let items) = result["keptBehind"]
    else {
      status = .failed(L("We couldn’t confirm whether the updates moved."))
      return
    }
    let kept = items.isEmpty ? nil : Kept(from: origin.thread, items: items)
    status = .moved(Destination(thread: target, kept: kept))
  }

  mutating func fail(_ error: Error) {
    guard let error = error as? ChatFailure, error.status != 401, error.refusedDefinitively else {
      status = .failed(L("We couldn’t confirm whether the updates moved."))
      return
    }
    status = .refused(Self.refusal(error.code))
  }

  private static func refusal(_ code: String) -> String {
    switch code {
    case "NOTHING_TO_MOVE": L("Nothing reports into this conversation now.")
    case "SKIP_WHEN_EMPTY": L("This schedule posts only when its conversation has something new, so it stays here.")
    case "THREAD_NOT_FOUND": L("These updates were already moved, or this conversation is gone.")
    case "CLIENT_REQUEST_ID_REUSED":
      L("That attempt can’t be repeated. Choose “Move updates to a new conversation” again to start over.")
    case "DESTINATION_NOT_FOUND":
      L("The conversation these updates went to was deleted. Move them again to start a new one.")
    case "DESTINATION_REFUSED":
      L("Updates can’t move into that conversation. Move them to a new conversation instead.")
    case "SAME_CONVERSATION": L("These updates already arrive in that conversation.")
    default: L("The updates were not moved.")
    }
  }
}

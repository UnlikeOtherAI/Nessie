import NessieUI
import SwiftUI

/// What this screen answered, remembered so the settled card can say it.
enum DevLocalAnswer: Equatable {
  case decision(String)
  case answers, secret, refused
}

/// How a session's requests are read. Ported from admin/src/lib/executor-session-requests.ts.
enum DevRequests {
  static let approvalKinds: Set<String> = ["command", "file_change", "permission"]
  private static let refusals = [
    "EXECUTOR_SESSION_ANSWER_INVALID": "invalid",
    "EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED": "alreadyAnswered",
    "EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE": "notAnswerable",
    "EXECUTOR_SESSION_REQUEST_NOT_PENDING": "notPending",
    "EXECUTOR_STATE_TRANSITION_INVALID": "unavailable"
  ]
  private static let settledDecisions = [
    "accept": "approved", "accept_for_session": "approvedForSession", "cancel": "declinedAndStopped",
    "decline": "declined"
  ]

  static func refusalKey(_ code: String) -> String { refusals[code] ?? "other" }

  static func byOpened(_ requests: [ChatValue], pending: Bool) -> [ChatValue] {
    requests.filter { ($0["status"].text == "pending") == pending }
      .sorted { $0["openedAt"].text < $1["openedAt"].text }
  }

  /// The provider's own buttons, or the two every provider accepts.
  static func decisions(_ request: ChatValue) -> [String] {
    let own = request["decisions"].items.map(\.text)
    return own.isEmpty ? ["accept", "decline"] : own
  }

  /// The approval a message typed while it waits declines: the oldest answerable one that takes a decline.
  static func declinedByMessage(_ requests: [ChatValue]) -> ChatValue? {
    byOpened(requests, pending: true).first {
      approvalKinds.contains($0["kind"].text) && $0["answerable"].yes && decisions($0).contains("decline")
    }
  }

  static func settledKey(_ request: ChatValue, _ local: DevLocalAnswer?) -> String {
    let reason = request["reason"].text
    switch request["status"].text {
    case "cancelled": return reason == "turn_interrupted" ? "interrupted" : "cancelled"
    case "expired":
      if reason == "provider_exited" { return "providerExited" }
      return reason == "executor_restarted" ? "computerRestarted" : "expired"
    default: break
    }
    if reason == "answered_elsewhere" { return "answeredElsewhere" }
    if case .decision(let decision) = local { return decision }
    // Read back after a reload, or answered by somebody else: said without "you".
    if let said = settledDecisions[request["decision"].text] { return said }
    if request["kind"].text == "secret" { return request["destination"].text.isEmpty ? "secretSent" : "secretSaved" }
    return "answered"
  }

  static func decisionTitle(_ decision: String, kind: String) -> String {
    guard decision.hasPrefix("accept") else { return devText("request.decision." + decision) }
    return devText("request.decision." + (kind == "permission" ? "allow." : "approve.") + decision)
  }
}

/// What every request card on one session's screen knows about where it is.
struct DevSessionContext {
  let api: ChatAPI
  let base: String
  let computer: String
  /// The coding agent asking, in its everyday name.
  let program: String
  let canInteract: Bool
  let online: Bool
  let model: DevSessionModel
  let refresh: () -> Void
}

/// What still waits, one card per request; what settled before this screen answered anything folds away above.
struct DevSessionRequests: View {
  let context: DevSessionContext
  let requests: [ChatValue]

  var body: some View {
    let settled = DevRequests.byOpened(requests, pending: false)
    let earlier = settled.filter { context.model.answered[$0.id] == nil }
    let shown = settled.filter { context.model.answered[$0.id] != nil }
      + DevRequests.byOpened(requests, pending: true)
    if !earlier.isEmpty {
      NessieDisclosure(
        devCount("request.earlier", earlier.count),
        isExpanded: Binding(get: { context.model.showsEarlier }, set: { context.model.showsEarlier = $0 })
      ) {
        ForEach(earlier, id: \.id) { DevSessionRequestCard(context: context, request: $0) }
      }
    }
    ForEach(shown, id: \.id) { DevSessionRequestCard(context: context, request: $0) }
  }
}

import NessieUI
import SwiftUI

/// One owner action on a session, a message, an interrupt or an answer, from the press to the computer's word on it.
/// The body names the action by an id this screen chose, so a retry after a lost response repeats that action and
/// never sends a second one. Ported from admin/src/facades/executors/session-actions.ts.
@MainActor @Observable final class DevSessionAction {
  private(set) var submitted: [String: Any]?
  private(set) var outcome: ChatValue?
  /// The server's code when it refused the action outright; nothing was stored.
  private(set) var refused: String?
  private(set) var statusFailed = false
  private var posting = false
  private var postFailed = false
  private var tracked: String?
  private var round = 0

  @ObservationIgnored var onReceived: (() -> Void)?
  @ObservationIgnored var onRefused: (() -> Void)?
  /// Questions whose answers were typed masked; they are dropped as soon as the server has them.
  @ObservationIgnored private var masked: Set<String> = []

  var state: String { outcome?["state"].text ?? "" }
  var code: String { outcome?["code"].text ?? "" }
  var busy: Bool { posting || (tracked != nil && outcome == nil) || state == "pending" }
  /// The server did not confirm it has the action; Retry repeats the same id.
  var unconfirmed: Bool { refused == nil && (postFailed || (submitted != nil && tracked == nil && !posting)) }
  /// The id of an action the computer has finished with, whatever it said.
  var settledID: String { state.isEmpty || state == "pending" ? "" : tracked ?? "" }
  var pollKey: String { (tracked ?? "") + "-" + String(round) }
  var kind: String { submitted?["kind"] as? String ?? "" }
  var submittedID: String { submitted?["id"] as? String ?? "" }
  var sentText: String {
    submitted?["message"] as? String ?? (submitted?["answer"] as? [String: Any])?["feedback"] as? String ?? ""
  }

  func submit(_ api: ChatAPI, _ base: String, _ body: [String: Any], masked: Set<String> = []) {
    guard api.isActive else { return }
    submitted = body
    outcome = nil
    tracked = nil
    refused = nil
    statusFailed = false
    self.masked = masked
    post(api, base)
  }

  func retry(_ api: ChatAPI, _ base: String) { post(api, base) }

  /// An attempt kept on the device from before the screen was left.
  func recover(_ body: [String: Any], received: Bool) {
    guard submitted == nil else { return }
    submitted = body
    if received { tracked = body["id"] as? String }
  }

  private func post(_ api: ChatAPI, _ base: String) {
    guard let body = submitted, !posting, api.isActive else { return }
    posting = true
    postFailed = false
    Task {
      do {
        let value = try await api.get(base + "/actions", "POST", body)
        tracked = value.id
        outcome = value
        forgetSecrets()
        posting = false
        let received = onReceived
        release()
        received?()
      } catch let failure as ChatFailure where failure.refusedDefinitively {
        refused = failure.code.isEmpty ? "UNKNOWN" : failure.code
        forgetSecrets()
        posting = false
        let refusedHere = onRefused
        release()
        refusedHere?()
      } catch {
        postFailed = true
        posting = false
      }
    }
  }

  /// Follows the action's own status until it settles. Run from the view that shows it.
  func follow(_ api: ChatAPI, _ base: String) async {
    while let id = tracked, state.isEmpty || state == "pending", !Task.isCancelled, api.isActive {
      try? await Task.sleep(for: .seconds(1))
      if Task.isCancelled { return }
      if await check(api, base, id) { return }
    }
  }

  func refetch(_ api: ChatAPI, _ base: String) {
    guard let id = tracked ?? (submitted?["id"] as? String) else { return }
    round += 1
    Task { _ = await check(api, base, id) }
  }

  /// True when this reader may no longer ask.
  private func check(_ api: ChatAPI, _ base: String, _ id: String) async -> Bool {
    do {
      let value = try await api.get(base + "/actions/" + ClientsLink.segment(id))
      guard value.id == id, tracked == id else { return false }
      outcome = value
      statusFailed = false
      return false
    } catch {
      guard !Task.isCancelled else { return true }
      statusFailed = true
      return [403, 404, 410].contains((error as? ChatFailure)?.status ?? 0)
    }
  }

  /// Nothing more will be sent under this id, so what was to happen after it is let go.
  private func release() {
    onReceived = nil
    onRefused = nil
  }

  private func forgetSecrets() {
    guard var body = submitted, var answer = body["answer"] as? [String: Any] else { return }
    answer["secret"] = nil
    if let answers = answer["answers"] as? [[String: Any]] {
      answer["answers"] = answers.filter { !masked.contains($0["questionId"] as? String ?? "") }
    }
    body["answer"] = answer
    submitted = body
  }
}

/// Where one action stands: refused, waiting, accepted, unconfirmable or expired, and Retry when the server never
/// said it had the action. A message and an answer bring their own sentences.
struct DevSessionDelivery<Extra: View>: View {
  let api: ChatAPI
  let base: String
  let action: DevSessionAction
  let describe: (String) -> String
  let describeRefusal: (String) -> String
  @ViewBuilder var extra: (String) -> Extra

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if let code = action.refused { NessieNotice(describeRefusal(code), tone: .warning) }
      if !action.state.isEmpty {
        NessieNotice(describe(action.state), tone: tone)
        extra(action.state)
      }
      if action.unconfirmed {
        NessieNotice(devText("chat.error"), tone: .danger)
        NessieButton(devText("chat.retry")) { action.retry(api, base) }
      }
      if action.statusFailed {
        NessieNotice(devText("chat.statusError"), tone: .danger)
        NessieButton(devText("chat.retry")) { action.refetch(api, base) }
      }
    }
    .task(id: action.pollKey) { await action.follow(api, base) }
  }

  private var tone: NessieTone {
    switch action.state {
    case "failed": return .danger
    case "outcome_unknown", "expired": return .warning
    default: return .neutral
    }
  }
}

extension DevSessionDelivery where Extra == EmptyView {
  init(
    api: ChatAPI, base: String, action: DevSessionAction,
    describe: @escaping (String) -> String, describeRefusal: @escaping (String) -> String
  ) {
    self.init(api: api, base: base, action: action, describe: describe, describeRefusal: describeRefusal) { _ in
      EmptyView()
    }
  }
}

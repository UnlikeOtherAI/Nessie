import NessieUI
import SwiftUI

/// The one-time review a press on a Computers card answers with. The confirmation token stays in this value,
/// in memory: it goes only into the calls that confirm, cancel or verify this one change.
struct NativeExecutorReview: Equatable {
  let id: String
  let isPromotion: Bool
  let token: String
  /// Tells one press from the next, so each starts its sheet afresh.
  let press = UUID()

  init?(_ result: ChatValue) {
    let review = result["executorReview"]
    let token = review["confirmationToken"].text
    guard result["status"].text == "open", !token.isEmpty else { return nil }
    let change = review["accessChangeId"].text
    let promotion = review["promotionId"].text
    if UUID(uuidString: change) != nil {
      (id, isPromotion) = (change, false)
    } else if UUID(uuidString: promotion) != nil {
      (id, isPromotion) = (promotion, true)
    } else {
      return nil
    }
    self.token = token
  }
}

@MainActor private final class NativeExecutorReviewModel: ObservableObject {
  let api: ChatAPI
  let review: NativeExecutorReview
  /// The prepared access change, or the prepared promotion, as the server holds it.
  @Published private(set) var record: ChatValue = .null
  @Published private(set) var revisions: [ChatValue] = []
  @Published private(set) var agent: String?
  @Published private(set) var person: String?
  @Published private(set) var loadFailed = false
  @Published private(set) var busy = false
  @Published private(set) var problem: String?
  @Published private(set) var challenge = ""
  @Published private(set) var needsAuthenticator = false
  @Published var password = ""
  @Published var code = ""
  @Published var authenticator = ""

  init(api: ChatAPI, review: NativeExecutorReview) {
    self.api = api
    self.review = review
  }

  private var path: String {
    let kind = review.isPromotion ? "executor-workspace-promotions" : "executor-access-changes"
    return "/api/v1/executors/" + kind + "/" + review.id
  }

  // MARK: Reading

  func load() async {
    loadFailed = false
    do {
      let read = try await api.get(path)
      guard api.isActive, !Task.isCancelled else { return }
      guard read != .null else {
        loadFailed = true
        return
      }
      if !review.isPromotion { await describe(read) }
      record = read
    } catch {
      if !Task.isCancelled { loadFailed = true }
    }
  }

  /// The names and permissions the change refers to. One that cannot be read is said on the sheet, which then
  /// offers only to cancel.
  private func describe(_ read: ChatValue) async {
    let change = read["change"]
    let agentID = NativeExecutorTerms.agentID(change)
    let personID = NativeExecutorTerms.personID(change)
    do {
      if !agentID.isEmpty {
        let agents = try await api.get("/api/v1/agents?scope=all").items
        agent = agents.first { $0.id == agentID }.map { $0["name"].text }
      }
      if !personID.isEmpty {
        let people = try await api.get("/api/v1/identity/users").items
        person = people.first { $0.id == personID }.map { $0["displayName"].text }
      }
      let executor = read["executorId"].text
      guard UUID(uuidString: executor) != nil else { return }
      revisions = try await api.get("/api/v1/executors/" + executor + "/access")["descriptorRevisions"].items
    } catch {
      if !Task.isCancelled { problem = chatProblem(error, fallback: L("This card is unavailable.")) }
    }
  }

  // MARK: What may be pressed

  var change: ChatValue { record["change"] }
  var copy: NativeExecutorChangeCopy { NativeExecutorTerms.copy(change, agent: agent, person: person) }
  private var method: String { record["verificationMethod"].text }
  private var verifies: Bool { record["requiresFreshVerification"].yes }
  var usesCode: Bool { !review.isPromotion && verifies && method == "sso_code" }
  var unsupported: Bool { !review.isPromotion && verifies && method != "password" && !usesCode }
  var usesPassword: Bool { review.isPromotion || (verifies && method == "password") }

  private var latest: ChatValue? { revisions.max { $0["revision"].count < $1["revision"].count } }
  private var named: ChatValue? { revisions.first { $0["revision"].count == change["revision"].count } }
  var policyFound: Bool { change["kind"].text != "descriptor_review" || named != nil }
  private var grantsAll: Bool {
    ["agent_executor_access", "agent_executor_grant"].contains(change["kind"].text)
      && change["state"].text == "allowed"
  }
  private var grantReady: Bool { !grantsAll || latest?["reviewStatus"].text == "active" }

  /// The permissions this change hands over, when it hands any over.
  var permissions: [NativeExecutorTerms.Line] {
    if change["kind"].text == "descriptor_review" {
      guard let named else { return [] }
      return NativeExecutorTerms.permissions(named, keys: named["operationKeys"].items.map(\.text))
    }
    guard grantsAll, let latest, grantReady else { return [] }
    let keys = NativeExecutorTerms.wholeSuite(latest["operationKeys"].items.map(\.text))
    return NativeExecutorTerms.permissions(latest, keys: keys)
  }

  /// What a whole grant still leaves to a person, or why it cannot be made yet.
  var grantNote: String? {
    guard grantsAll else { return nil }
    if !grantReady { return L("Approve the machine’s permissions before adding an agent.") }
    let promotes = latest?["operationKeys"].items.contains { $0.text == "workspace.promote" } == true
    return promotes ? L("Applying draft changes to the machine still requires a person’s approval.") : nil
  }

  private func sixDigits(_ text: String) -> Bool { text.count == 6 && text.allSatisfy { "0123456789".contains($0) } }

  var title: String {
    if review.isPromotion { return L("Confirm workspace promotion") }
    return record == .null ? L("Review computer change") : copy.title
  }

  var confirmLabel: String {
    if review.isPromotion { return L("Confirm promotion") }
    if usesCode && challenge.isEmpty { return busy ? L("Sending code…") : L("Send code to approve") }
    return record == .null ? L("Confirm") : copy.action
  }

  var canConfirm: Bool {
    guard record != .null, !busy, record["status"].text == "pending" else { return false }
    if usesPassword && password.isEmpty { return false }
    if review.isPromotion { return true }
    if unsupported || !copy.reviewable || !policyFound || !grantReady { return false }
    if usesCode && !challenge.isEmpty {
      return sixDigits(code) && (!needsAuthenticator || sixDigits(authenticator))
    }
    return true
  }

  // MARK: Pressing

  private func run(_ fallback: String, _ work: () async throws -> Void) async -> Bool {
    guard !busy else { return false }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      try await work()
      return true
    } catch {
      problem = chatProblem(error, fallback: fallback)
      return false
    }
  }

  private func requestCode() async throws {
    let answer = try await api.get(path + "/verification", "POST", ["confirmationToken": review.token])
    let id = answer["challengeId"].text
    guard !id.isEmpty else { throw ChatFailure(message: L("Unable to send a new code.")) }
    challenge = id
    needsAuthenticator = answer["twoFactorRequired"].yes
    code = ""
    authenticator = ""
  }

  func resend() async {
    _ = await run(L("Unable to send a new code.")) { try await requestCode() }
  }

  /// True once the change is confirmed, so the sheet can close.
  func confirm() async -> Bool {
    guard canConfirm else { return false }
    if usesCode && challenge.isEmpty {
      await resend()
      return false
    }
    var body: [String: Any] = ["confirmationToken": review.token]
    if usesCode {
      var proof = ["challengeId": challenge, "code": code]
      if needsAuthenticator { proof["twoFactorCode"] = authenticator }
      body["ssoVerification"] = proof
    } else if usesPassword {
      body["currentPassword"] = password
    }
    let fallback = review.isPromotion ? L("Unable to promote workspace draft.") : L("Unable to confirm access change.")
    return await run(fallback) { _ = try await api.get(path + "/confirm", "POST", body) }
  }

  func reject() async -> Bool {
    let fallback = review.isPromotion
      ? L("Unable to reject workspace promotion.") : L("Unable to reject access change.")
    return await run(fallback) {
      _ = try await api.get(path + "/reject", "POST", ["confirmationToken": review.token])
    }
  }
}

/// The review of one prepared Computers change, over the card that asked for it.
struct NativeExecutorReviewSheet: ViewModifier {
  @StateObject private var model: NativeExecutorReviewModel
  @State private var presented = false
  private let done: () -> Void

  init(api: ChatAPI, review: NativeExecutorReview, done: @escaping () -> Void) {
    _model = StateObject(wrappedValue: NativeExecutorReviewModel(api: api, review: review))
    self.done = done
  }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        model.title, isPresented: $presented, size: .large,
        confirm: NessieSheetAction(model.confirmLabel, disabled: !model.canConfirm, isLoading: model.busy) {
          Task { if await model.confirm() { presented = false } }
        }
      ) {
        NativeExecutorReviewForm(model: model) { presented = false }
      }
      .onAppear { presented = true }
      .onChange(of: presented) { _, open in
        if !open { done() }
      }
      .task { await model.load() }
  }
}

private struct NativeExecutorReviewForm: View {
  @ObservedObject var model: NativeExecutorReviewModel
  let close: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if model.record != .null {
        if model.review.isPromotion { promotion } else { access }
        proof
        if let problem = model.problem { NessieNotice(problem, tone: .danger) }
        NessieButton(model.review.isPromotion ? L("Reject") : L("Cancel change"), destructive: true) {
          Task { if await model.reject() { close() } }
        }.disabled(model.busy)
      } else if model.loadFailed {
        NessieErrorState(
          model.review.isPromotion
            ? L("This prepared promotion could not be loaded. It may have expired.")
            : L("This prepared change could not be loaded. It may have expired."),
          layout: .inline, retry: { Task { await model.load() } })
      } else {
        NessieSpinner(model.review.isPromotion ? L("Loading prepared promotion…") : L("Loading prepared change…"))
      }
    }.padding(.horizontal, NessieSpace.s16)
  }

  @ViewBuilder private var promotion: some View {
    Text(L("Applying writes to the folder on the computer only if the computer rebuilds the same file list "
      + "and the folder has not changed.")).nessieText(.body, .ink)
    Text(String(
      format: L("Reviewed changes to apply: %1$@. Expires at %2$@."), model.record["changeCount"].scalarText,
      expiry)
    ).nessieText(.caption, .inkMuted)
    Text(model.record["manifestDigest"].text).nessieText(.caption, .inkMuted).textSelection(.enabled)
  }

  private var expiry: String {
    let raw = model.record["expiresAt"].text
    return chatDate(raw)?.formatted(date: .abbreviated, time: .shortened) ?? raw
  }

  @ViewBuilder private var access: some View {
    Text(model.copy.description).nessieText(.body, .ink)
    ForEach(model.permissions) { line in
      if line.warning {
        NessieNotice(line.text, tone: .warning)
      } else {
        Text(line.text).nessieText(.label, .ink)
      }
    }
    if let note = model.grantNote { Text(note).nessieText(.label, .inkMuted) }
    if !model.policyFound {
      NessieNotice(
        L("The computer’s permissions could not be loaded. Close this change and try again."), tone: .danger)
    }
    if model.unsupported {
      NessieNotice(
        L("Your sign-in provider does not yet support the extra identity check needed for this change."),
        tone: .danger)
    }
  }

  @ViewBuilder private var proof: some View {
    if model.usesPassword {
      NessieFormField(L("Confirm with current password")) {
        NessieTextField(L("Confirm with current password"), text: $model.password, isSecure: true)
          .textContentType(.password)
          .secretOnScreen(!model.password.isEmpty)
      }
    }
    if model.usesCode {
      Text(model.challenge.isEmpty
        ? L("To protect your computer, confirm this change with a code sent to your sign-in email.")
        : L("We sent a code to your sign-in email. Enter it to approve this change.")
      ).nessieText(.label, .inkMuted)
      if !model.challenge.isEmpty {
        NessieFormField(L("Email verification code")) {
          NessieTextField(L("Email verification code"), text: $model.code)
            .keyboardType(.numberPad).textContentType(.oneTimeCode)
        }
        if model.needsAuthenticator {
          NessieFormField(L("Authenticator code")) {
            NessieTextField(L("Authenticator code"), text: $model.authenticator)
              .keyboardType(.numberPad).textContentType(.oneTimeCode)
          }
        }
        NessieButton(L("Send a new code"), variant: .plain) { Task { await model.resend() } }.disabled(model.busy)
      }
    }
  }
}

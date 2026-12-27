import NessieUI
import SwiftUI

/// The folder edits from the reader's runs that wait to be applied, and the confirmation of one.
struct AdminComputerDrafts: View {
  let session: AdminSession
  /// Nil lists every computer's edits.
  let computerID: String?
  @StateObject private var actions = AdminComputerActions()
  @State private var promotion = ""
  @State private var token = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !promotion.isEmpty {
        AdminComputerPromotionReview(session: session, promotionID: promotion, token: token) {
          promotion = ""
          token = ""
          actions.refresh()
        }
      } else {
        AdminComputerNote(adminText("executors.drafts.description"))
        if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
        AdminComputerLoad(
          id: "drafts:\(actions.revision)", failure: adminText("executors.drafts.loadFailed"), load: read
        ) { data in
          list(data.0, names: data.1)
        }
      }
    }
  }

  private func read() async throws -> ([ChatValue], [String: String]) {
    let drafts = try await session.get("/api/v1/executors/executor-workspace-reviews/mine").items
    let catalogue = try? await session.get("/api/v1/executors")
    var names: [String: String] = [:]
    for computer in catalogue?.items ?? [] { names[computer.id] = computer["label"].text }
    return (drafts.filter { computerID == nil || $0["executorId"].text == computerID }, names)
  }

  @ViewBuilder private func list(_ drafts: [ChatValue], names: [String: String]) -> some View {
    if drafts.isEmpty {
      NessieEmptyState(
        computerID == nil
          ? adminText("executors.drafts.empty") : adminText("executors.drafts.emptyComputer"))
    }
    ForEach(drafts, id: \.self) { draft in
      let count = draft["changes"].items.count
      let time = AdminComputerWords.dateTime(draft["acknowledgedAt"].text)
      let name = names[draft["executorId"].text] ?? adminText("executors.drafts.computer")
      NessieSection {
        NessieListRow(
          name + " · "
            + adminText("executors.drafts.change_\(adminComputerForm(count))", ["count": "\(count)"]),
          subtitle: time.isEmpty
            ? adminText("executors.drafts.reviewed")
            : adminText("executors.drafts.reviewedAt", ["time": time]))
      }
      AdminComputerButton(
        title: actions.busy == draft["commandId"].text
          ? adminText("executors.drafts.preparing") : adminText("executors.drafts.apply"),
        variant: .secondary, busy: actions.busy == draft["commandId"].text
      ) { prepare(draft["commandId"].text) }
    }
  }

  private func prepare(_ commandID: String) {
    actions.run(commandID, session, failure: adminText("executors.drafts.prepareFailed")) {
      let reply = try await session.post(
        "/api/v1/executors/executor-workspace-promotions", ["reviewCommandId": commandID])
      token = reply["confirmationToken"].text
      promotion = reply["promotionId"].text
    }
  }
}

/// Applying one reviewed edit to the real folder, confirmed with the current password or a sign-in code.
struct AdminComputerPromotionReview: View {
  let session: AdminSession
  let promotionID: String
  /// Held in memory only.
  let token: String
  let done: () -> Void
  @State private var password = ""
  @State private var challenge = AdminComputerChallenge()
  @State private var busy = false
  @State private var error = ""

  private var path: String {
    "/api/v1/executors/executor-workspace-promotions/" + adminSegment(promotionID)
  }

  var body: some View {
    AdminComputerLoad(
      id: promotionID, failure: adminText("executors.review.promotionLoadFailed"),
      load: { try await session.get(path) }
    ) { promotion in
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        AdminComputerNote(adminText("executors.review.promotionDescription"))
        AdminComputerNote(adminText("executors.review.promotionSummary", [
          "count": "\(promotion["changeCount"].count)",
          "expires": AdminComputerWords.dateTime(promotion["expiresAt"].text)
        ]))
        NessieCodeBlock(promotion["manifestDigest"].text).nessiePageMargin()
        if token.isEmpty {
          NessieNotice(adminText("executors.review.missingPromotion"), tone: .danger).nessiePageMargin()
        } else {
          confirmation(promotion["verificationMethod"].text)
        }
      }
    }
  }

  @ViewBuilder private func confirmation(_ method: String) -> some View {
    if !error.isEmpty { NessieNotice(error, tone: .danger).nessiePageMargin() }
    switch method {
    case "password":
      NessieFormField(adminText("executors.review.currentPassword")) {
        NessieTextField(adminText("executors.review.currentPassword"), text: $password, isSecure: true)
      }
      .nessiePageMargin()
      confirmButton { ["confirmationToken": token, "currentPassword": password] }
    case "sso_code" where challenge.started:
      AdminComputerCodeFields(challenge: $challenge) { Task { await send() } }
      confirmButton { ["confirmationToken": token, "ssoVerification": challenge.verification] }
        .disabled(!challenge.complete)
    case "sso_code":
      AdminComputerNote(adminText("executors.review.verifyDescription"))
      AdminComputerButton(title: adminText("executors.review.sendCode"), busy: busy) { Task { await send() } }
    default:
      NessieNotice(adminText("executors.review.verificationUnsupported"), tone: .danger).nessiePageMargin()
    }
    AdminComputerButton(title: adminText("executors.review.reject"), variant: .secondary) {
      Task { await decide("/reject", ["confirmationToken": token]) }
    }
  }

  private func confirmButton(_ body: @escaping () -> [String: Any]) -> some View {
    AdminComputerButton(title: adminText("executors.review.confirmPromotion"), busy: busy) {
      Task { await decide("/confirm", body()) }
    }
  }

  @MainActor private func send() async {
    guard !busy else { return }
    busy = true
    error = ""
    defer { busy = false }
    do {
      challenge = AdminComputerChallenge(
        try await session.post(path + "/verification", ["confirmationToken": token]))
    } catch let failure {
      error = session.errorMessage(failure, fallback: adminText("executors.review.resendFailed"))
    }
  }

  @MainActor private func decide(_ tail: String, _ body: [String: Any]) async {
    guard !busy else { return }
    busy = true
    error = ""
    defer { busy = false }
    do {
      try await session.post(path + tail, body)
      password = ""
      challenge = AdminComputerChallenge()
      done()
    } catch let failure {
      error = session.errorMessage(
        failure,
        fallback: tail == "/confirm"
          ? adminText("executors.review.promoteFailed")
          : adminText("executors.review.rejectPromotionFailed"))
    }
  }
}

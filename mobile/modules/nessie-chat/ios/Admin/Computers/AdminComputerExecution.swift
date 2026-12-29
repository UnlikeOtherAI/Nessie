import NessieUI
import SwiftUI

private let executionBase = "/api/v1/executors/t3/execution"

private struct AdminComputerExecutionData {
  let computer: ChatValue
  let offers: [ChatValue]
  let enrollments: [ChatValue]
}

/// The permission that lets a computer's protected service run T3 tasks. A person approves it, never a tool.
struct AdminComputerExecutionKeys: View {
  let session: AdminSession
  let computerID: String
  @StateObject private var actions = AdminComputerActions()
  @State private var selected: String
  @State private var requests: [String: String] = [:]
  @State private var challenge = AdminComputerChallenge()
  @State private var revoking = false

  init(session: AdminSession, computerID: String, enrollmentID: String) {
    self.session = session
    self.computerID = computerID
    let hex = enrollmentID.count == 64 && enrollmentID.allSatisfy(\.isHexDigit)
    _selected = State(initialValue: hex ? enrollmentID : "")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      AdminComputerLoad(
        id: "execution:\(actions.revision)", every: .seconds(5),
        failure: adminText("executors.executionIssuer.unavailable"), load: read
      ) { data in
        if let enrollment = data.enrollments.first(where: { $0["enrollmentId"].text == selected }) {
          review(enrollment, computer: data.computer)
        } else {
          AdminComputerNote(adminText("executors.executionIssuer.explanation"))
          list(data)
        }
      }
    }
  }

  private func read() async throws -> AdminComputerExecutionData {
    let query = "?executorId=" + adminQuery(computerID)
    let computer = try await session.get(adminComputerPath(computerID))
    let offers = try await session.get(executionBase + "/issuer-offers" + query).items
    let enrollments = try await session.get(executionBase + "/issuer-enrollments" + query).items
    return AdminComputerExecutionData(
      computer: computer,
      offers: offers.filter { $0["descriptor"]["executorId"].text == computerID },
      enrollments: enrollments.filter { $0["descriptor"]["executorId"].text == computerID })
  }

  private func status(_ enrollment: ChatValue) -> String {
    let status = enrollment["status"].text
    if status == "revoked" { return "revoked" }
    if let expires = DevTime.date(enrollment["expiresAt"].text), expires <= Date() { return "expired" }
    if status != "active", case .number(let millis) = enrollment["challenge"]["expiresAtMs"],
      millis <= Date().timeIntervalSince1970 * 1000 {
      return "expired"
    }
    return status
  }

  private func expiryLabel(_ state: String) -> String {
    adminText(state == "active" ? "executors.retainedImport.expires" : "executors.executionIssuer.originalExpiry")
  }

  @ViewBuilder private func list(_ data: AdminComputerExecutionData) -> some View {
    if data.offers.isEmpty { AdminComputerNote(adminText("executors.executionIssuer.empty")) }
    ForEach(data.offers, id: \.self) { offer in
      let id = offer["offerId"].text
      NessieSection {
        NessieListRow(
          adminText("executors.executionIssuer.candidate"),
          subtitle: AdminComputerWords.dateTime(offer["expiresAt"].text), subtitleLines: 3)
        descriptor(offer["descriptor"])
      }
      AdminComputerButton(
        title: adminText("executors.executionIssuer.request"), busy: actions.busy == id
      ) { request(id) }
    }
    NessieSection(adminText("executors.executionIssuer.permissions")) {
      if data.enrollments.isEmpty {
        NessieListRow(adminText("executors.executionIssuer.noPermissions"), titleLines: 6)
      }
      ForEach(data.enrollments, id: \.self) { enrollment in
        let state = status(enrollment)
        let expiry = AdminComputerWords.dateTime(enrollment["expiresAt"].text)
        NessieListRow(
          adminText("executors.executionIssuer.status.\(state)"),
          subtitle: "\(expiryLabel(state))\n\(expiry)", accessory: .chevron,
          titleLines: 8, subtitleLines: 4
        ) {
          challenge = AdminComputerChallenge()
          revoking = false
          selected = enrollment["enrollmentId"].text
        }
      }
    }
  }

  @ViewBuilder private func descriptor(_ descriptor: ChatValue) -> some View {
    NessieValueRow(
      adminText("executors.executionIssuer.origin"), value: descriptor["pairedOrigin"].text,
      isMonospaced: true)
    NessieValueRow(
      adminText("executors.executionIssuer.release"), value: descriptor["custody"]["releaseDigest"].text,
      isMonospaced: true)
    NessieValueRow(
      adminText("executors.executionIssuer.service"),
      value: descriptor["custody"]["serviceImageDigest"].text, isMonospaced: true)
    NessieValueRow(
      adminText("executors.retainedImport.fingerprint"), value: descriptor["keyId"].text, isMonospaced: true)
  }

  @ViewBuilder private func review(_ enrollment: ChatValue, computer: ChatValue) -> some View {
    let state = status(enrollment)
    let request = state == "pending-local" || state == "pending-human"
    let id = enrollment["enrollmentId"].text
    NessiePageHeader(
      adminText(request ? "executors.executionIssuer.title" : "executors.executionIssuer.statusTitle"),
      subtitle: adminText("executors.executionIssuer.status.\(state)"))
    AdminComputerNote(adminText(request ? "executors.executionIssuer.explanation" : "executors.executionIssuer.scope"))
    NessieSection {
      NessieValueRow(adminText("executors.retainedImport.computer"), value: computer["label"].text)
      NessieValueRow(adminText("executors.retainedImport.team"), value: session.viewer.teamName)
      if ["pending-local", "pending-human"].contains(enrollment["status"].text),
        case .number(let millis) = enrollment["challenge"]["expiresAtMs"] {
        let deadline = Date(timeIntervalSince1970: millis / 1_000)
        NessieValueRow(
          adminText("executors.executionIssuer.approvalDeadline"),
          value: AdminComputerWords.dateTime(deadline.ISO8601Format()))
      }
      NessieValueRow(
        expiryLabel(state),
        value: AdminComputerWords.dateTime(enrollment["expiresAt"].text))
      NessieValueRow(adminText("executors.retainedImport.enrollmentId"), value: id, isMonospaced: true)
      descriptor(enrollment["descriptor"])
    }
    if state == "pending-local" {
      NessieNotice(
        adminText("executors.executionIssuer.localStep", ["computer": computer["label"].text]))
      .nessiePageMargin()
    }
    if state == "pending-human" { approval(enrollment) }
    if ["pending-local", "pending-human", "active"].contains(state) {
      if revoking {
        NessieNotice(adminText("executors.executionIssuer.revokeExplanation"), tone: .warning).nessiePageMargin()
      }
      AdminComputerButton(
        title: revoking
          ? adminText("executors.executionIssuer.confirmRevoke") : adminText("executors.executionIssuer.revoke"),
        variant: .secondary, destructive: true, busy: actions.busy == "revoke"
      ) {
        if revoking { revoke(id) } else { revoking = true }
      }
    }
    let cancelling = request || (revoking && state == "active")
    AdminComputerButton(title: adminText(cancelling ? "common.cancel" : "common.close"), variant: .plain) {
      selected = ""
      challenge = AdminComputerChallenge()
      revoking = false
    }
  }

  @ViewBuilder private func approval(_ enrollment: ChatValue) -> some View {
    let id = enrollment["enrollmentId"].text
    if challenge.started && !challenge.expired {
      AdminComputerCodeFields(challenge: $challenge) { send(id) }
      AdminComputerButton(
        title: adminText("executors.executionIssuer.approve"), busy: actions.busy == "approve"
      ) { approve(id, keyID: enrollment["descriptor"]["keyId"].text) }
    } else {
      if challenge.started {
        NessieNotice(adminText("executors.retainedImport.codeExpired"), tone: .warning).nessiePageMargin()
      }
      AdminComputerNote(adminText("executors.review.verifyDescription"))
      AdminComputerButton(title: adminText("executors.review.sendCode"), busy: actions.busy == "send") {
        send(id)
      }
    }
  }

  private func request(_ offerID: String) {
    let requestID = requests[offerID] ?? UUID().uuidString.lowercased()
    requests[offerID] = requestID
    actions.run(offerID, session, failure: adminText("executors.retainedImport.requestFailed")) {
      let reply = try await session.post(
        executionBase + "/issuer-enrollments", ["offerId": offerID, "requestId": requestID])
      selected = reply["enrollmentId"].text
    }
  }

  private func send(_ id: String) {
    actions.run("send", session, failure: adminText("executors.review.resendFailed")) {
      let reply = try await session.post(
        executionBase + "/issuer-enrollments/" + adminSegment(id) + "/verification")
      challenge = AdminComputerChallenge(reply)
    }
  }

  private func approve(_ id: String, keyID: String) {
    guard challenge.complete else {
      actions.error = adminText("executors.retainedImport.verificationFailed")
      return
    }
    let verification = challenge.verification
    actions.run("approve", session, failure: adminText("executors.retainedImport.verificationFailed")) {
      try await session.post(
        executionBase + "/issuer-enrollments/" + adminSegment(id) + "/approve",
        ["keyId": keyID, "ssoVerification": verification])
      challenge = AdminComputerChallenge()
    }
  }

  private func revoke(_ id: String) {
    actions.run("revoke", session, failure: adminText("executors.retainedImport.requestFailed")) {
      try await session.delete(executionBase + "/issuer-enrollments/" + adminSegment(id))
      revoking = false
    }
  }
}

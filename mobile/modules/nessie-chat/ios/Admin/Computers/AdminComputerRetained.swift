import NessieUI
import SwiftUI

private let retainedBase = "/api/v1/executors/retained-t3-import"

private struct AdminComputerRetainedData {
  let computer: String
  let offers: [ChatValue]
  let enrollments: [ChatValue]
  let grants: [ChatValue]
}

/// Which permission is open, and what the person is about to do with it.
private enum AdminComputerRetainedOpen: Equatable {
  case issuer(String)
  case grant(String)
}

/// Bringing a computer's older T3 history in. Every approval here is the person's own.
struct AdminComputerRetainedImport: View {
  let session: AdminSession
  let computerID: String
  @StateObject private var actions = AdminComputerActions()
  @State private var open: AdminComputerRetainedOpen?
  @State private var requests: [String: String] = [:]
  @State private var challenge = AdminComputerChallenge()

  init(session: AdminSession, computerID: String, enrollmentID: String, grantID: String) {
    self.session = session
    self.computerID = computerID
    var chosen: AdminComputerRetainedOpen?
    if !enrollmentID.isEmpty { chosen = .issuer(enrollmentID) }
    if !grantID.isEmpty { chosen = enrollmentID.isEmpty ? .grant(grantID) : nil }
    _open = State(initialValue: chosen)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if session.query["retainedEnrollment"] != nil && session.query["retainedGrant"] != nil {
        NessieNotice(adminText("executors.retainedImport.invalidReview"), tone: .warning).nessiePageMargin()
      }
      if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      AdminComputerLoad(
        id: "retained:\(actions.revision)", every: .seconds(5),
        failure: adminText("executors.retainedImport.unavailable"), load: read
      ) { data in
        switch open {
        case .issuer(let id)?:
          if let issuer = data.enrollments.first(where: { $0["enrollmentId"].text == id }) {
            issuerReview(issuer, computer: data.computer)
          } else {
            list(data)
          }
        case .grant(let id)?:
          if let grant = data.grants.first(where: { $0["grantId"].text == id }) {
            grantReview(grant)
          } else {
            list(data)
          }
        case nil:
          list(data)
        }
      }
    }
  }

  private func read() async throws -> AdminComputerRetainedData {
    let query = "?executorId=" + adminQuery(computerID)
    let discovery = try await session.get(retainedBase + "/issuers" + query)
    let grants = try await session.get(retainedBase + "/grants" + query).items
    let computer = try await session.get(adminComputerPath(computerID))
    return AdminComputerRetainedData(
      computer: computer["label"].text,
      offers: discovery["offers"].items.filter { $0["executorId"].text == computerID },
      enrollments: discovery["enrollments"].items.filter {
        $0["challenge"]["executorId"].text == computerID
      },
      grants: grants.filter { $0["challenge"]["executorId"].text == computerID })
  }

  private func source(_ value: ChatValue) -> String {
    let environment = value["environmentId"].text
    return environment.isEmpty ? adminText("executors.retainedImport.sourceFallback") : environment
  }

  private func show(_ next: AdminComputerRetainedOpen?) {
    challenge = AdminComputerChallenge()
    actions.error = nil
    open = next
  }

  @ViewBuilder private func list(_ data: AdminComputerRetainedData) -> some View {
    if data.offers.isEmpty && data.enrollments.isEmpty {
      NessieEmptyState(adminText("executors.retainedImport.empty"))
    }
    ForEach(data.offers, id: \.self) { offer in
      let id = offer["offerId"].text
      NessieSection {
        NessieListRow(source(offer), titleLines: 4)
        NessieValueRow(
          adminText("executors.retainedImport.fingerprint"), value: offer["keyId"].text, isMonospaced: true)
      }
      AdminComputerButton(
        title: adminText("executors.retainedImport.prepare"), busy: actions.busy == id
      ) { requestIssuer(id) }
    }
    NessieSection(adminText("executors.retainedImport.title")) {
      if data.enrollments.isEmpty {
        NessieListRow(adminText("executors.retainedImport.noPermissions"), titleLines: 6)
      }
      ForEach(data.enrollments, id: \.self) { issuer in
        NessieListRow(
          source(issuer["challenge"]),
          subtitle: adminText("executors.retainedImport.status.\(issuer["status"].text)"),
          accessory: .chevron, titleLines: 4, subtitleLines: 8
        ) { show(.issuer(issuer["enrollmentId"].text)) }
      }
      ForEach(data.grants, id: \.self) { grant in
        NessieListRow(
          source(grant["challenge"]),
          subtitle: adminText("executors.retainedImport.importStatus.\(grant["status"].text)"),
          accessory: .chevron, titleLines: 4, subtitleLines: 8
        ) { show(.grant(grant["grantId"].text)) }
      }
    }
    AdminComputerButton(title: adminText("executors.retainedImport.refresh"), variant: .plain) {
      actions.refresh()
    }
  }

  private func facts(_ challenge: ChatValue, expires: Double?) -> some View {
    let expiry = expires.map { millis in
      AdminComputerWords.dateTime(ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: millis / 1000)))
    }
    return NessieSection {
      NessieValueRow(
        adminText("executors.retainedImport.environmentId"), value: challenge["environmentId"].text,
        isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.sourceRoot"), value: challenge["physicalRootKey"].text,
        isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.admittedRoot"), value: challenge["admittedRootKey"].text,
        isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.databaseIdentity"), value: challenge["databaseIdentity"].text,
        isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.environmentIdentity"),
        value: challenge["environmentIdentity"].text, isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.recipient"),
        value: adminText("executors.retainedImport.currentRecipient"))
      NessieValueRow(
        adminText("executors.retainedImport.recipientSubject"), value: challenge["recipient"]["subject"].text,
        isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.team"),
        value: adminText("executors.retainedImport.currentTeam"))
      NessieValueRow(
        adminText("executors.retainedImport.teamId"), value: challenge["recipient"]["teamId"].text,
        isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.expires"),
        value: expiry ?? adminText("executors.retainedImport.expiryUnavailable"))
    }
  }

  private func millis(_ value: ChatValue) -> Double? {
    if case .number(let number) = value { return number }
    return nil
  }

  @ViewBuilder private func issuerReview(_ issuer: ChatValue, computer: String) -> some View {
    let id = issuer["enrollmentId"].text
    let status = issuer["status"].text
    let terms = issuer["challenge"]
    let expires = millis(terms["expiresAtMs"])
    if status == "active" {
      NessiePageHeader(
        adminText("executors.retainedImport.review.import"),
        subtitle: adminText("executors.retainedImport.explain.import"))
    } else {
      NessiePageHeader(
        adminText("executors.retainedImport.review.issuer"),
        subtitle: adminText("executors.retainedImport.explain.issuer"))
    }
    NessieNotice(adminText("executors.retainedImport.status.\(status)")).nessiePageMargin()
    facts(terms, expires: expires)
    NessieSection {
      NessieValueRow(adminText("executors.retainedImport.enrollmentId"), value: id, isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.fingerprint"), value: terms["keyId"].text, isMonospaced: true)
    }
    if status == "pending-local" {
      NessieNotice(adminText("executors.retainedImport.localConfirmation", ["computer": computer])).nessiePageMargin()
    }
    if status == "pending-human" { approval(id, keyID: terms["keyId"].text) }
    if status == "active" {
      NessieNotice(adminText("executors.retainedImport.baseline"), tone: .warning).nessiePageMargin()
      NessieSection {
        NessieValueRow(
          adminText("executors.retainedImport.scope"),
          value: adminText("executors.retainedImport.wholeSource"))
      }
      AdminComputerButton(
        title: adminText("executors.retainedImport.action.import"), busy: actions.busy == "import"
      ) { requestImport(id, expires: expires) }
    }
    if ["pending-local", "pending-human", "active"].contains(status) {
      AdminComputerButton(
        title: adminText("executors.retainedImport.action.revoke"), variant: .secondary, destructive: true,
        busy: actions.busy == "revoke"
      ) { revoke("/issuer-enrollments/" + adminSegment(id)) }
      AdminComputerNote(adminText("executors.retainedImport.explain.revoke"))
    }
    AdminComputerButton(title: adminText("common.close"), variant: .plain) { show(nil) }
  }

  @ViewBuilder private func grantReview(_ grant: ChatValue) -> some View {
    let id = grant["grantId"].text
    let status = grant["status"].text
    let selection = grant["selection"]
    let threads = selection["threadIds"].items.map(\.text)
    let projects = selection["projectIds"].items.map(\.text)
    NessiePageHeader(
      adminText("executors.retainedImport.review.revoke"),
      subtitle: adminText("executors.retainedImport.explain.revoke"))
    NessieNotice(adminText("executors.retainedImport.importStatus.\(status)")).nessiePageMargin()
    facts(grant["challenge"], expires: millis(grant["expiresAtMs"]))
    NessieSection {
      NessieValueRow(adminText("executors.retainedImport.grantId"), value: id, isMonospaced: true)
      NessieValueRow(
        adminText("executors.retainedImport.scope"),
        value: selection["kind"].text == "whole_source"
          ? adminText("executors.retainedImport.wholeSource")
          : adminText(
            "executors.retainedImport.selected_\(adminComputerForm(threads.count))",
            ["count": "\(threads.count)"]))
    }
    if !threads.isEmpty {
      NessieSection(adminText("executors.retainedImport.originalThreads")) {
        ForEach(threads, id: \.self) { NessieListRow($0, titleLines: 3) }
      }
    }
    if !projects.isEmpty {
      NessieSection(adminText("executors.retainedImport.originalProjects")) {
        ForEach(projects, id: \.self) { NessieListRow($0, titleLines: 3) }
      }
    }
    if ["pending", "active"].contains(status) {
      AdminComputerButton(
        title: adminText("executors.retainedImport.action.revoke"), variant: .secondary, destructive: true,
        busy: actions.busy == "revoke"
      ) { revoke("/grants/" + adminSegment(id)) }
    }
    AdminComputerButton(title: adminText("common.close"), variant: .plain) { show(nil) }
  }

  @ViewBuilder private func approval(_ id: String, keyID: String) -> some View {
    if challenge.started && !challenge.expired {
      AdminComputerCodeFields(challenge: $challenge) { send(id) }
      AdminComputerButton(
        title: adminText("executors.retainedImport.action.issuer"), busy: actions.busy == "approve"
      ) { approve(id, keyID: keyID) }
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

  private func requestID(_ key: String) -> String {
    if let id = requests[key] { return id }
    let id = UUID().uuidString.lowercased()
    requests[key] = id
    return id
  }

  /// A refusal is the person's own account or team; anything else may be retried with the same id.
  private func run(_ id: String, _ work: @escaping @MainActor () async throws -> Void) {
    actions.run(id, session, failure: adminText("executors.retainedImport.requestFailed")) {
      do {
        try await work()
      } catch let error as ChatFailure where error.status == 403 {
        actions.error = adminText("executors.retainedImport.denied")
      }
    }
  }

  private func requestIssuer(_ offerID: String) {
    let request = requestID(offerID)
    run(offerID) {
      let reply = try await session.post(
        retainedBase + "/issuer-enrollments", ["offerId": offerID, "requestId": request])
      open = .issuer(reply["enrollmentId"].text)
    }
  }

  private func requestImport(_ enrollmentID: String, expires: Double?) {
    guard let expires else {
      actions.error = adminText("executors.retainedImport.importUnavailable")
      return
    }
    let request = requestID("import:" + enrollmentID)
    run("import") {
      let reply = try await session.post(retainedBase + "/challenges", [
        "requestId": request, "issuerEnrollmentId": enrollmentID, "selection": ["kind": "whole_source"],
        "acceptedBaseline": "not_attested_by_original_source", "grantExpiresAtMs": Int64(expires)
      ])
      open = .grant(reply["challengeId"].text)
    }
  }

  private func revoke(_ tail: String) {
    run("revoke") {
      try await session.delete(retainedBase + tail)
    }
  }

  private func send(_ id: String) {
    run("send") {
      let reply = try await session.post(
        retainedBase + "/issuer-enrollments/" + adminSegment(id) + "/verification")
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
        retainedBase + "/issuer-enrollments/" + adminSegment(id) + "/approve", [
          "keyId": keyID, "delegation": "prospective-source-issuer", "ssoVerification": verification
        ])
      challenge = AdminComputerChallenge()
    }
  }
}

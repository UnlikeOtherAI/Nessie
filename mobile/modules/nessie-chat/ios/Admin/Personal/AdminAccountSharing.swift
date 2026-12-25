import AuthenticationServices
import NessieUI
import SwiftUI

private let adminSharesPath = "/api/v1/comms/mailbox-shares"

private func adminShareFailure(_ code: String) -> String {
  switch code {
  case "MESSAGE_NOT_RECEIVED": return adminText("settingsConnections.mailShare.delivery")
  case "ADDRESS_IN_USE": return adminText("settingsConnections.mailShare.existing")
  case "CHALLENGE_UNAVAILABLE": return adminText("settingsConnections.mailShare.unavailable")
  case "SEND_IN_PROGRESS": return adminText("settingsConnections.mailShare.sendInProgress")
  case "SIGN_IN_FAILED": return adminText("settingsConnections.mailShare.loginFailed")
  case "SHARE_EXPIRED": return adminText("settingsConnections.mailShare.expired")
  case "TEAM_MEMBERSHIP_REQUIRED": return adminText("settingsConnections.mailShare.membershipRequired")
  default: return adminText("settingsConnections.mailShare.failed")
  }
}

/// Offering a private mailbox to the team, when the person may.
struct AdminAccountShare: View {
  let session: AdminSession
  let facts: AdminAccountFacts
  let onPermissions: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var sharing = false
  @State var asked = false

  private var kind: String { facts.google ? "google" : "mailbox" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      AdminPersonalLoad(
        key: "shares-\(runner.version)",
        load: { try await session.get(adminSharesPath) }
      ) { data in
        offer(data)
      }
    }
  }

  @ViewBuilder private func offer(_ data: ChatValue) -> some View {
    let team = data["teamName"].text
    if !team.isEmpty && data["canApprove"].yes {
      let launch = adminText("settingsConnections.mailShare.start", ["team": team])
      NessieButtonRow {
        NessieButton(launch, icon: .users) { sharing = true }
      }
      .nessiePageMargin()
      .nessieSheet(launch, isPresented: $sharing, size: .large) {
        AdminShareReview(
          session: session, kind: kind, sourceID: facts.recordID, team: team,
          pending: pending(data["requests"].items),
          onPermissions: {
            sharing = false
            onPermissions()
          },
          onChanged: { runner.refresh() },
          onClose: { sharing = false })
      }
      .onAppear {
        guard !asked else { return }
        asked = true
        sharing = session.query["reviewChannel"] == "team"
      }
    }
  }

  private func pending(_ requests: [ChatValue]) -> ChatValue {
    let source = facts.google ? "gmail" : "mailbox"
    return requests.first {
      $0["own"].yes && $0["sourceKind"].text == source && $0["sourceId"].text == facts.recordID
    } ?? .null
  }
}

/// What sharing does, what is still needed, and the one next step.
struct AdminShareReview: View {
  let session: AdminSession
  let kind: String
  let sourceID: String
  let team: String
  let pending: ChatValue
  let onPermissions: () -> Void
  let onChanged: () -> Void
  let onClose: () -> Void
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()
  @State var password = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "share-review-\(runner.version)", failure: adminText("settingsConnections.mailShare.failed"),
        load: {
          try await session.get(adminSharesPath + "/" + kind + "/" + adminSegment(sourceID))
        }
      ) { checked in
        review(checked)
      }
      AdminPersonalProblem(message: runner.error)
      NessieButtonRow {
        NessieButton(adminText("settingsConnections.mailboxTransfer.cancel")) { cancel() }
          .disabled(runner.isBusy)
      }
      .nessiePageMargin()
    }
  }

  private func needsPassword(_ checked: ChatValue) -> Bool {
    checked["endpointId"].text.isEmpty && kind == "mailbox" && pending == .null
  }

  private func action(_ checked: ChatValue) -> String {
    if !checked["endpointId"].text.isEmpty {
      return adminText("settingsConnections.mailShare.openChannel")
    }
    if kind == "google" && !checked["canShare"].yes {
      return checked["consent"].items.isEmpty
        ? adminText("settingsConnections.mailShare.permissions")
        : adminText("settingsConnections.mailShare.googleConsent")
    }
    if needsPassword(checked) { return adminText("settingsConnections.mailShare.verifyStart") }
    if pending != .null && !pending["verified"].yes {
      return adminText("settingsConnections.mailShare.check")
    }
    return adminText("settingsConnections.mailShare.enable", ["team": team])
  }

  @ViewBuilder private func explanation(_ checked: ChatValue) -> some View {
    let address = checked["address"].text
    let values = ["address": address, "team": team]
    if !checked["endpointId"].text.isEmpty {
      NessieNotice(adminText("settingsConnections.mailShare.alreadyShared", values))
        .nessiePageMargin()
    } else {
      AdminPersonalHint(text: adminText("settingsConnections.mailShare.audience", values))
      NessieNotice(
        adminText("settingsConnections.mailShare.retention") + " "
          + adminText("settingsConnections.mailShare.oneWay"),
        tone: .warning
      )
      .nessiePageMargin()
      if kind == "google" {
        AdminPersonalHint(text: adminText("settingsConnections.mailShare.googleScope"))
      }
      if pending != .null && !pending["verified"].yes {
        NessieNotice(adminText("settingsConnections.mailShare.sent", ["address": address]))
          .nessiePageMargin()
      }
    }
  }

  @ViewBuilder private func review(_ checked: ChatValue) -> some View {
    NessieSectionHeader(
      adminText(
        "settingsConnections.mailShare.title", ["team": team, "address": checked["address"].text]))
    explanation(checked)
    if needsPassword(checked) {
      NessieFormField(adminText("settingsConnections.mailShare.password")) {
        NessieTextField(
          adminText("settingsConnections.mailShare.password"), text: $password, isSecure: true)
      }
      .nessiePageMargin()
    }
    NessieButtonRow {
      NessieButton(action(checked), variant: .primary, isLoading: runner.busy == "confirm") {
        confirm(checked)
      }
      .disabled(needsPassword(checked) && password.isEmpty)
    }
    .nessiePageMargin()
  }

  private func show(_ channelID: String) {
    onClose()
    session.open("/comms/accounts/" + adminSegment(channelID))
  }

  private func confirm(_ checked: ChatValue) {
    let channel = checked["endpointId"].text
    if !channel.isEmpty {
      show(channel)
      return
    }
    if kind == "google" && !checked["canShare"].yes && checked["consent"].items.isEmpty {
      onPermissions()
      return
    }
    runner.run("confirm", reload: true) {
      do {
        try await advance(checked)
      } catch let failure as ChatFailure {
        throw ChatFailure(message: adminShareFailure(failure.code))
      }
    }
  }

  private func advance(_ checked: ChatValue) async throws {
    if kind == "google" && !checked["canShare"].yes {
      _ = try await adminAuthorizeConsent(
        session, browser: browser, provider: "google", capabilities: checked["consent"].items.map(\.text),
        connectionID: sourceID, loginHint: checked["address"].text)
    } else if needsPassword(checked) {
      _ = try await session.post(
        adminSharesPath,
        ["id": sourceID, "kind": "mailbox", "password": password, "shareExistingAndFutureMail": true])
      password = ""
      onChanged()
    } else if pending != .null && !pending["verified"].yes {
      _ = try await session.post(adminSharesPath + "/" + adminSegment(pending.id) + "/verify")
      onChanged()
    } else {
      try await publish(checked)
    }
  }

  private func publish(_ checked: ChatValue) async throws {
    let result: ChatValue
    if kind == "google" {
      result = try await session.post(
        adminSharesPath + "/google/" + adminSegment(sourceID),
        [
          "teamId": checked["teamId"].text, "address": checked["address"].text,
          "revision": checked["revision"].count, "shareExistingAndFutureMail": true
        ])
    } else {
      result = try await session.post(adminSharesPath + "/" + adminSegment(pending.id) + "/approve")
    }
    if !result["endpointId"].text.isEmpty { show(result["endpointId"].text) }
  }

  /// Leaving a half-done share withdraws it.
  private func cancel() {
    password = ""
    guard pending != .null else {
      onClose()
      return
    }
    runner.run(failure: adminText("settingsConnections.mailShare.failed"), reload: false) {
      _ = try await session.post(adminSharesPath + "/" + adminSegment(pending.id) + "/cancel")
      onChanged()
      onClose()
    }
  }
}

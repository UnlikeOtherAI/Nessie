import NessieUI
import SwiftUI

/// Turning a private mailbox into a team channel, after its owner reviews what the team will read.
struct AccountShareBlock: View {
  let session: AdminSession
  let sourceID: String
  /// `gmail` or `mailbox`.
  let kind: String
  /// Google needs a permission the account does not yet hold: open its permissions.
  let onPermissions: () -> Void

  @State private var shares: ChatValue = .null
  @State private var open = false
  @State private var opened = false

  var body: some View {
    let team = shares["teamName"].text
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      LoadStandIn()
      if !team.isEmpty && shares["canApprove"].yes {
        AppsAction(title: adminText("settingsConnections.mailShare.start", ["team": team])) {
          open = true
        }
      }
    }
    .task { await load() }
    .nessieSheet(
      adminText("settingsConnections.mailShare.start", ["team": team]), isPresented: $open, size: .large
    ) {
      if open {
        AccountShareReview(
          session: session, sourceID: sourceID, kind: kind, team: team, requests: shares["requests"].items,
          onReload: load, onPermissions: onPermissions
        ) { open = false }
      }
    }
  }

  private func load() async {
    guard let answer = try? await session.get("/api/v1/comms/mailbox-shares") else { return }
    shares = answer
    if !opened && session.query["reviewChannel"] == "team" && !answer["teamName"].text.isEmpty {
      opened = true
      open = true
    }
  }
}

private struct AccountShareReview: View {
  let session: AdminSession
  let sourceID: String
  let kind: String
  let team: String
  let requests: [ChatValue]
  let onReload: () async -> Void
  let onPermissions: () -> Void
  let onClose: () -> Void

  @State private var review: ChatValue?
  @State private var password = ""
  @State private var failure: String?
  @State private var busy = false
  @State private var turn = 0

  private var segment: String { kind == "gmail" ? "google" : "mailbox" }
  private var pending: ChatValue? {
    requests.first {
      $0["own"].yes && $0["sourceKind"].text == kind && $0["sourceId"].text == sourceID
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      if let review {
        explanation(review)
      } else if failure == nil {
        NessieSpinner(adminText("settingsConnections.page.accountListLoading"))
      }
      AppsFailure(message: failure)
      if let review { confirmButton(review) }
      AppsAction(title: adminText("settingsConnections.mailboxTransfer.cancel"), disabled: busy) {
        cancel()
      }
    }
    .task(id: turn) { await load() }
  }

  private func load() async {
    do {
      let answer = try await session.get(
        "/api/v1/comms/mailbox-shares/\(segment)/\(adminSegment(sourceID))")
      if !Task.isCancelled { review = answer }
    } catch is CancellationError {
      return
    } catch {
      failure = adminText("settingsConnections.mailShare.failed")
    }
  }

  private func needsPassword(_ review: ChatValue) -> Bool {
    review["endpointId"].text.isEmpty && kind == "mailbox" && pending == nil
  }

  @ViewBuilder private func explanation(_ review: ChatValue) -> some View {
    let address = review["address"].text
    let values = ["address": address, "team": team]
    if !review["endpointId"].text.isEmpty {
      AppsProse(text: adminText("settingsConnections.mailShare.alreadyShared", values), muted: false)
    } else {
      AppsProse(text: adminText("settingsConnections.mailShare.audience", values), muted: false)
      NessieNotice(
        adminText("settingsConnections.mailShare.retention") + " "
          + adminText("settingsConnections.mailShare.oneWay"),
        tone: .warning
      )
      .nessiePageMargin()
      if kind == "gmail" { AppsProse(text: adminText("settingsConnections.mailShare.googleScope")) }
      if let pending, !pending["verified"].yes {
        NessieNotice(adminText("settingsConnections.mailShare.sent", ["address": address]))
          .nessiePageMargin()
      }
      if needsPassword(review) {
        NessieFormField(adminText("settingsConnections.mailShare.password")) {
          NessieTextField("", text: $password, isSecure: true)
        }
        .nessiePageMargin()
      }
    }
  }

  private func actionTitle(_ review: ChatValue) -> String {
    if !review["endpointId"].text.isEmpty { return adminText("settingsConnections.mailShare.openChannel") }
    if kind == "gmail" && !review["canShare"].yes {
      return review["consent"].items.isEmpty
        ? adminText("settingsConnections.mailShare.permissions")
        : adminText("settingsConnections.mailShare.googleConsent")
    }
    if needsPassword(review) { return adminText("settingsConnections.mailShare.verifyStart") }
    if let pending, !pending["verified"].yes { return adminText("settingsConnections.mailShare.check") }
    return adminText("settingsConnections.mailShare.enable", ["team": team])
  }

  private func confirmButton(_ review: ChatValue) -> some View {
    AppsAction(
      title: actionTitle(review), variant: .primary,
      disabled: busy || (needsPassword(review) && password.isEmpty), loading: busy
    ) {
      busy = true
      failure = nil
      Task {
        do {
          try await confirm(review)
        } catch is CancellationError {
          busy = false
          return
        } catch {
          failure = message(error)
        }
        busy = false
      }
    }
  }

  private func showChannel(_ endpointID: String) {
    onClose()
    session.open("/comms/accounts/\(adminSegment(endpointID))")
  }

  private func confirm(_ review: ChatValue) async throws {
    let endpoint = review["endpointId"].text
    if !endpoint.isEmpty { return showChannel(endpoint) }
    if kind == "gmail" && !review["canShare"].yes {
      let consent = review["consent"].appsStrings
      if consent.isEmpty {
        onClose()
        onPermissions()
        return
      }
      let answer = try await session.post(
        "/api/v1/comms/connections/google/start",
        ["connectionId": sourceID, "loginHint": review["address"].text, "capabilities": consent])
      session.openExternal(answer["authorizeUrl"].text)
      return
    }
    if kind == "mailbox" && pending == nil {
      try await session.post(
        "/api/v1/comms/mailbox-shares",
        ["id": sourceID, "kind": kind, "password": password, "shareExistingAndFutureMail": true])
      password = ""
      await onReload()
      return
    }
    if let pending, !pending["verified"].yes {
      try await session.post("/api/v1/comms/mailbox-shares/\(adminSegment(pending.id))/verify")
      await onReload()
      turn += 1
      return
    }
    let answer: ChatValue
    if kind == "gmail" {
      answer = try await session.post(
        "/api/v1/comms/mailbox-shares/google/\(adminSegment(sourceID))",
        [
          "teamId": review["teamId"].text, "address": review["address"].text,
          "revision": review["revision"].count, "shareExistingAndFutureMail": true,
        ])
    } else {
      answer = try await session.post(
        "/api/v1/comms/mailbox-shares/\(adminSegment(pending?.id ?? ""))/approve")
    }
    showChannel(answer["endpointId"].text)
  }

  private func cancel() {
    guard !busy else { return }
    guard let pending else { return onClose() }
    busy = true
    Task {
      do {
        try await session.post("/api/v1/comms/mailbox-shares/\(adminSegment(pending.id))/cancel")
        await onReload()
        onClose()
      } catch {
        failure = message(error)
      }
      busy = false
    }
  }

  private func message(_ error: Error) -> String {
    switch (error as? ChatFailure)?.code ?? "" {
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
}

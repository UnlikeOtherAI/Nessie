import NessieUI
import SwiftUI
import UIKit

/// Linking a plan with a key from the provider's console.
struct AiPlanKeyForm: View {
  let session: AdminSession
  let provider: ChatValue
  let subscriptionID: String
  let onClose: () -> Void

  @State private var key = ""
  @State private var invalid = false
  @StateObject private var write = AppsWrite()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(provider["termsNote"].text).nessiePageMargin()
      NessieFormField(
        adminText("settingsConnections.subscription.keyLabel"),
        error: invalid || write.failure != nil
          ? adminText("settingsConnections.subscription.keyError") : nil
      ) {
        NessieTextField(
          adminText("settingsConnections.subscription.pasteKey"), text: $key, isSecure: true,
          hasError: invalid)
      }
      .nessiePageMargin()
      AppsAction(
        title: write.busy
          ? adminText("settingsConnections.subscription.checking")
          : adminText("settingsConnections.subscription.link"),
        variant: .primary, disabled: write.busy, action: submit)
      AppsAction(
        title: adminText("settingsConnections.subscription.cancel"), disabled: write.busy, action: onClose)
    }
  }

  private func submit() {
    let typed = key.trimmingCharacters(in: .whitespacesAndNewlines)
    invalid = typed.count < 8
    if invalid { return }
    write.run(session, fallback: adminText("settingsConnections.subscription.keyError")) {
      try await session.post(
        "/api/v1/inference/model-subscriptions",
        ["apiKey": typed, "provider": provider["key"].text, "subscriptionId": subscriptionID])
      key = ""
      onClose()
    }
  }
}

/// Linking a plan by entering a code at the provider, then confirming the account that answered.
struct AiPlanDeviceSignIn: View {
  let session: AdminSession
  let provider: ChatValue
  let subscriptionID: String
  let onClose: () -> Void

  private enum Phase: Equatable {
    case starting
    case waiting
    case confirm(String)
    case failed(String)
  }

  @State private var phase = Phase.starting
  @State private var start: ChatValue = .null
  @State private var copied = false
  @State private var confirmed = false
  @StateObject private var write = AppsWrite()

  private var base: String { "/api/v1/inference/model-subscriptions/device" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(provider["termsNote"].text).nessiePageMargin()
      content
      AppsFailure(message: write.failure)
      AppsAction(title: closeTitle, disabled: write.busy, action: onClose)
    }
    .task { await run() }
    .onDisappear { abandon() }
  }

  private var closeTitle: String {
    if case .failed = phase { return adminText("settingsConnections.device.close") }
    return adminText("settingsConnections.send.cancel")
  }

  @ViewBuilder private var content: some View {
    switch phase {
    case .starting:
      NessieSpinner(adminText("settingsConnections.device.starting"))
    case .waiting:
      let code = start["userCode"].text
      AppsProse(text: adminText("settingsConnections.device.instructions"), muted: false)
      NessieCodeBlock(code).nessiePageMargin()
      AppsAction(
        title: copied
          ? adminText("settingsConnections.device.copied")
          : adminText("settingsConnections.device.copyCode")
      ) {
        UIPasteboard.general.string = code
        copied = true
      }
      AppsAction(title: adminText("settingsConnections.device.openPage"), variant: .primary) {
        session.openExternal(
          start["verificationUriComplete"].appsText ?? start["verificationUri"].text)
      }
      NessieNotice(adminText("settingsConnections.device.onlyStarted"), tone: .warning)
        .nessiePageMargin()
    case .confirm(let account):
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.device.signedInAs", ["account": account]),
          subtitle: adminText("settingsConnections.device.confirmOnly"), titleLines: 3, subtitleLines: 6)
      }
      AppsAction(
        title: write.busy
          ? adminText("settingsConnections.device.connecting")
          : adminText("settingsConnections.device.yesConnect"),
        variant: .primary, disabled: write.busy, action: confirm)
    case .failed(let message):
      NessieNotice(message, tone: .danger).nessiePageMargin()
    }
  }

  private func run() async {
    guard start.appsMissing else { return }
    let fallback = adminText("settingsConnections.device.startFailed")
    do {
      let answer = try await session.post(
        "\(base)/start", ["provider": provider["key"].text, "subscriptionId": subscriptionID])
      start = answer
      phase = .waiting
    } catch {
      phase = .failed(session.errorMessage(error, fallback: fallback))
      return
    }
    await poll()
  }

  private func poll() async {
    var interval = max(start["intervalMs"].appsNumber, 1000)
    while !Task.isCancelled && phase == .waiting {
      do {
        try await Task.sleep(nanoseconds: UInt64(interval) * 1_000_000)
        let answer = try await session.post("\(base)/poll", ["stateToken": start["stateToken"].text])
        switch answer["status"].text {
        case "awaiting_confirmation":
          phase = .confirm(answer["accountLabel"].appsText ?? answer["accountId"].text)
        case "denied":
          phase = .failed(adminText("settingsConnections.device.denied"))
        case "expired":
          phase = .failed(adminText("settingsConnections.device.expired"))
        default:
          interval = max(answer["intervalMs"].appsNumber, 1000)
        }
      } catch is CancellationError {
        return
      } catch {
        phase = .failed(
          session.errorMessage(error, fallback: adminText("settingsConnections.device.checkFailed")))
      }
    }
  }

  private func confirm() {
    write.run(session, fallback: adminText("settingsConnections.device.completeFailed")) {
      try await session.post("\(base)/confirm", ["stateToken": start["stateToken"].text])
      confirmed = true
      onClose()
    }
  }

  /// A sign-in left unfinished is abandoned, so its code cannot be used later.
  private func abandon() {
    guard !confirmed, let token = start["stateToken"].appsText else { return }
    Task { try? await session.post("\(base)/cancel", ["stateToken": token]) }
  }
}

import NessieUI
import SwiftUI
import UIKit

let adminSubscriptionPath = "/api/v1/inference/model-subscriptions"

private func adminPlanBody(_ provider: ChatValue, _ subscriptionID: String?) -> [String: Any] {
  var body: [String: Any] = ["provider": provider["key"].text]
  if let subscriptionID { body["subscriptionId"] = subscriptionID }
  return body
}

private func adminPlanFailure(_ error: Error, _ fallback: String) -> String {
  if let failure = error as? ChatFailure, !failure.message.isEmpty { return failure.message }
  return fallback
}

/// Links one AI plan: a pasted key, or the provider's device sign-in.
struct AdminPlanLink: View {
  let session: AdminSession
  let provider: ChatValue
  var subscriptionID: String?
  let onDone: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !provider["termsNote"].text.isEmpty {
        NessieNotice(provider["termsNote"].text)
          .nessiePageMargin()
      }
      if provider["authStrategy"].text == "oauth_device" {
        AdminPlanDeviceSignIn(
          session: session, provider: provider, subscriptionID: subscriptionID, onDone: onDone)
      } else {
        AdminPlanKey(session: session, provider: provider, subscriptionID: subscriptionID, onDone: onDone)
      }
    }
  }
}

/// The pasted-key half. The key is never kept beyond this sheet.
struct AdminPlanKey: View {
  let session: AdminSession
  let provider: ChatValue
  var subscriptionID: String?
  let onDone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var key = ""
  @State var invalid = false

  private var failed: Bool { invalid || runner.error != nil }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(
        adminText("settingsConnections.subscription.keyLabel"),
        error: failed ? adminText("settingsConnections.subscription.keyError") : nil
      ) {
        NessieTextField(
          adminText("settingsConnections.subscription.pasteKey"), text: $key, isSecure: true, hasError: failed)
      }
      NessieButtonRow {
        NessieButton(submitTitle, variant: .primary, isLoading: runner.isBusy) { submit() }
        NessieButton(adminText("settingsConnections.subscription.cancel")) { onDone() }
      }
    }
    .nessiePageMargin()
  }

  private var submitTitle: String {
    runner.isBusy
      ? adminText("settingsConnections.subscription.checking")
      : adminText("settingsConnections.subscription.link")
  }

  private func submit() {
    let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
    invalid = trimmed.count < 8
    guard !invalid else { return }
    runner.run(reload: false) {
      var body = adminPlanBody(provider, subscriptionID)
      body["apiKey"] = trimmed
      _ = try await session.post(adminSubscriptionPath, body)
      key = ""
      onDone()
    }
  }
}

enum AdminDevicePhase {
  case starting
  case failed(String)
  case waiting(code: String, link: String)
  case confirm(account: String)
}

/// The device-code half: start, poll until the provider answers, then confirm whose account it is.
struct AdminPlanDeviceSignIn: View {
  let session: AdminSession
  let provider: ChatValue
  var subscriptionID: String?
  let onDone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var phase = AdminDevicePhase.starting
  @State var token: String?
  @State var copied = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      content
      NessieButtonRow {
        NessieButton(closeTitle) { onDone() }
      }
    }
    .nessiePageMargin()
    .task { await signIn() }
    .onDisappear { abandon() }
  }

  private var closeTitle: String {
    if case .failed = phase { return adminText("settingsConnections.device.close") }
    return adminText("settingsConnections.send.cancel")
  }

  @ViewBuilder private var content: some View {
    switch phase {
    case .starting:
      NessieSpinner()
      Text(adminText("settingsConnections.device.starting")).nessieText(.footnote, .inkMuted)
    case .failed(let message):
      NessieNotice(message, tone: .danger)
    case .waiting(let code, let link):
      waiting(code: code, link: link)
    case .confirm(let account):
      confirmation(account)
    }
  }

  @ViewBuilder private func waiting(code: String, link: String) -> some View {
    Text(adminText("settingsConnections.device.instructions")).nessieText(.footnote, .inkMuted)
    NessieCodeBlock(code)
    NessieButtonRow {
      NessieButton(copyTitle, icon: .copy) {
        UIPasteboard.general.string = code
        copied = true
      }
      NessieButton(
        adminText("settingsConnections.device.openPage"), icon: .externalLink, variant: .primary
      ) { session.openExternal(link) }
    }
    NessieNotice(adminText("settingsConnections.device.onlyStarted"), tone: .warning)
  }

  private var copyTitle: String {
    copied
      ? adminText("settingsConnections.device.copied")
      : adminText("settingsConnections.device.copyCode")
  }

  @ViewBuilder private func confirmation(_ account: String) -> some View {
    NessieSection {
      NessieListRow(
        adminText("settingsConnections.device.signedInAs", ["account": account]),
        subtitle: adminText("settingsConnections.device.confirmOnly"), titleLines: 3, subtitleLines: 4)
    }
    NessieButtonRow {
      NessieButton(confirmTitle, variant: .primary, isLoading: runner.isBusy) { confirm() }
    }
  }

  private var confirmTitle: String {
    runner.isBusy
      ? adminText("settingsConnections.device.connecting")
      : adminText("settingsConnections.device.yesConnect")
  }

  private func signIn() async {
    guard token == nil else { return }
    let started: ChatValue
    do {
      started = try await session.post(
        adminSubscriptionPath + "/device/start", adminPlanBody(provider, subscriptionID))
    } catch {
      phase = .failed(adminPlanFailure(error, adminText("settingsConnections.device.startFailed")))
      return
    }
    token = started["stateToken"].text
    if Task.isCancelled {
      abandon()
      return
    }
    let complete = started["verificationUriComplete"].text
    phase = .waiting(
      code: started["userCode"].text,
      link: complete.isEmpty ? started["verificationUri"].text : complete)
    await poll(every: max(started["intervalMs"].count, 2000))
  }

  private func poll(every milliseconds: Int) async {
    while !Task.isCancelled, let token {
      do {
        try await Task.sleep(for: .milliseconds(milliseconds))
        let result = try await session.post(adminSubscriptionPath + "/device/poll", ["stateToken": token])
        if settle(result) { return }
      } catch is CancellationError {
        return
      } catch {
        phase = .failed(adminPlanFailure(error, adminText("settingsConnections.device.checkFailed")))
        return
      }
    }
  }

  private func settle(_ result: ChatValue) -> Bool {
    switch result["status"].text {
    case "awaiting_confirmation":
      let label = result["accountLabel"].text
      phase = .confirm(account: label.isEmpty ? result["accountId"].text : label)
    case "denied":
      phase = .failed(adminText("settingsConnections.device.denied"))
    case "expired":
      phase = .failed(adminText("settingsConnections.device.expired"))
    default:
      return false
    }
    return true
  }

  private func confirm() {
    guard let token else { return }
    runner.run(reload: false) {
      do {
        _ = try await session.post(adminSubscriptionPath + "/device/confirm", ["stateToken": token])
      } catch {
        phase = .failed(adminPlanFailure(error, adminText("settingsConnections.device.completeFailed")))
        return
      }
      self.token = nil
      onDone()
    }
  }

  /// Leaving the sheet abandons the parked sign-in rather than leaving it waiting.
  private func abandon() {
    guard let pending = token else { return }
    token = nil
    Task { _ = try? await session.post(adminSubscriptionPath + "/device/cancel", ["stateToken": pending]) }
  }
}

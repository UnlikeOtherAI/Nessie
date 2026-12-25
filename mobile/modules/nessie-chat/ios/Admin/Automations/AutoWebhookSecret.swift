import NessieUI
import SwiftUI

/// Makes a webhook's one-time key inside its own sheet. The value lives only while this is on screen: it is
/// never kept in a model, a draft or a log.
struct AutoWebhookSecret: View {
  let session: AdminSession
  let trigger: String
  let issue: String
  @Binding var busy: Bool
  let close: () -> Void
  @Environment(\.scenePhase) private var phase
  @State private var requested = false
  @State private var value: String?
  @State private var failed = false
  @State private var copied = false

  private var active: Bool { !Task.isCancelled && phase == .active && session.active }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(adminText("triggers.facts.secret")) {
        if let value {
          NessieCodeBlock(value)
          NessieButton(copied ? adminText("common.copied") : adminText("common.copy"), variant: .secondary) {
            guard active else { return }
            SecretPasteboard.copy(value)
            copied = true
          }
        } else {
          if failed { NessieNotice(adminText("triggers.facts.secretFailed"), tone: .danger) }
          NessieButton(issue) {
            guard active, !busy else { return }
            busy = true
            failed = false
            requested = true
          }
          .disabled(busy)
        }
      }
      NessieButton(adminText("common.close"), variant: .secondary, fullWidth: true, action: close)
        .disabled(busy)
    }
    .nessiePageMargin()
    .privacySensitive()
    .secretOnScreen(value != nil)
    .task(id: requested) { await make() }
    .onChange(of: phase) { _, next in if next != .active { clear() } }
    .onDisappear(perform: clear)
  }

  private func make() async {
    guard requested else { return }
    defer {
      busy = false
      requested = false
    }
    guard active else { return }
    do {
      let path = "/api/v1/workflows/triggers/" + Auto.segment(trigger) + "/webhook-secret"
      let answer = try await session.post(path)
      guard active else { return }
      if let secret = Auto.filled(answer["secret"].text) { value = secret } else { failed = true }
    } catch {
      if active { failed = true }
    }
  }

  private func clear() {
    value = nil
    copied = false
    requested = false
    busy = false
  }
}

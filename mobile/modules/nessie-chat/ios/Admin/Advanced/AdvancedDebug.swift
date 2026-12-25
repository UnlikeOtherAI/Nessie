import NessieUI
import SwiftUI

/// Makes a single-use code that signs in elsewhere as this person. The code lives in this view only.
struct AdvancedDebugScreen: View {
  let session: AdminSession
  @StateObject private var actions = AdvancedActions()
  @State private var token = ""
  @State private var address = ""
  @State private var copied = false

  private var allowed: Bool { session.viewer.superAdmin && session.viewer.isUOA }

  private var code: String {
    let fields = ["url": address, "token": token]
    let options: JSONSerialization.WritingOptions = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    guard let data = try? JSONSerialization.data(withJSONObject: fields, options: options) else { return "" }
    return String(data: data, encoding: .utf8) ?? ""
  }

  var body: some View {
    AdminScreen(title: adminText("operations.adminPages.sessionDebug"), path: session.route.path) {
      AdvancedNotice(
        allowed ? adminText("common.sessionDebug.description") : adminText("common.sessionDebug.uoaRequired"))
      if !token.isEmpty {
        AdvancedField(adminText("common.sessionDebug.jsonLabel")) {
          NessieCodeBlock(code)
          NessieButton(
            copied ? adminText("common.sessionDebug.copied") : adminText("common.sessionDebug.copy"), icon: .copy
          ) {
            SecretPasteboard.copy(code)
            copied = true
          }
        }
        .privacySensitive()
      }
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        token.isEmpty ? adminText("common.sessionDebug.create") : adminText("common.sessionDebug.renew"),
        variant: .primary, loading: actions.busy != nil, disabled: !allowed, action: issue)
    }
    .secretOnScreen(!token.isEmpty)
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .seconds(2))
      if !Task.isCancelled { copied = false }
    }
    .onDisappear { token = "" }
  }

  /// A new code ends the one before it.
  private func issue() {
    guard allowed else { return }
    let body: [String: Any] = token.isEmpty ? [:] : ["previousToken": token]
    actions.run("issue", saying: adminText("common.sessionDebug.importFailed"), exactly: true) {
      let issued = try await session.post("/api/auth/debug-login/admin-issue", body)
      guard let next = issued["token"].text.advancedFilled else { throw ChatFailure(message: "") }
      address = issued["url"].text
      token = next
      copied = false
    }
  }
}

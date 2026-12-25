import NessieUI
import SwiftUI

/// Lets a product vouch for its own visitors: the exact site and public signing key it may use.
struct SiteAgentHostIdentity: View {
  let session: AdminSession
  let path: String
  @State private var current: ChatValue?
  @State private var tenant = ""
  @State private var key = ""
  @State private var tenantError: String?
  @State private var keyError: String?
  @State private var busy = false
  @State private var error: String?
  @State private var saved = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("siteAgents.hostIdentityTitle"))
      StoreNote(adminText("siteAgents.hostIdentityHelp"))
      if failed {
        NessieErrorState(adminText("siteAgents.loadError"), layout: .inline, retry: { attempt += 1 })
      } else if let current {
        fields(current)
      } else {
        NessieSpinner()
      }
    }
    .task(id: attempt) { await read() }
  }

  @ViewBuilder private func fields(_ current: ChatValue) -> some View {
    let health = current["health"].text
    StoreBlock {
      if health == "reauthorization_required" {
        NessieNotice(adminText("siteAgents.hostReauthorize"), tone: .warning) {}
      } else if health == "unavailable" {
        NessieNotice(adminText("siteAgents.hostUnavailable"), tone: .warning) {}
      }
      NessieFormField(adminText("siteAgents.hostTenant"), isRequired: true, error: tenantError) {
        NessieTextField(adminText("siteAgents.hostTenant"), text: $tenant, hasError: tenantError != nil)
      }
      NessieFormField(adminText("siteAgents.hostKey"), isRequired: true, error: keyError) {
        NessieTextArea(
          adminText("siteAgents.hostKey"), text: $key, maxLines: 16, hasError: keyError != nil)
      }
      if let error { NessieNotice(error, tone: .danger) {} }
      if saved { NessieNotice(adminText("siteAgents.saved"), tone: .success) {} }
      NessieButton(
        busy
          ? adminText("siteAgents.saving")
          : adminText("siteAgents.hostAuthorize"), variant: .primary, fullWidth: true,
        isLoading: busy
      ) {
        Task { await save(true) }
      }
      .disabled(busy)
      if current["enabled"].yes {
        NessieButton(
          adminText("siteAgents.hostDisable"), variant: .secondary, destructive: true, fullWidth: true
        ) {
          Task { await save(false) }
        }
        .disabled(busy)
      }
    }
  }

  @MainActor private func read() async {
    do {
      let answer = try await session.get(path)
      try Task.checkCancellation()
      current = answer
      tenant = answer["externalTenantRef"].text
      key = pretty(answer["publicKey"])
      failed = false
    } catch {
      guard !Task.isCancelled else { return }
      failed = true
    }
  }

  private func pretty(_ value: ChatValue) -> String {
    guard case .object = value,
          let data = try? JSONSerialization.data(
            withJSONObject: value.foundation, options: [.prettyPrinted, .sortedKeys])
    else { return "" }
    return String(data: data, encoding: .utf8) ?? ""
  }

  /// A public signing key is a flat JSON object of strings.
  private func publicKey(_ text: String) -> [String: String]? {
    guard let data = text.data(using: .utf8),
          let value = try? JSONSerialization.jsonObject(with: data)
    else { return nil }
    return value as? [String: String]
  }

  @MainActor private func save(_ enabled: Bool) async {
    guard !busy else { return }
    let reference = StoreText.trimmed(tenant)
    let text = StoreText.trimmed(key)
    let parsed = publicKey(text)
    tenantError = reference.isEmpty ? adminText("siteAgents.requiredField") : nil
    if text.isEmpty {
      keyError = adminText("siteAgents.requiredField")
    } else {
      keyError = parsed == nil ? adminText("siteAgents.hostKeyInvalid") : nil
    }
    saved = false
    error = nil
    guard tenantError == nil, keyError == nil, let parsed else { return }
    busy = true
    defer { busy = false }
    do {
      try await session.post(
        path, ["enabled": enabled, "publicKey": parsed, "externalTenantRef": reference])
      saved = true
      await read()
    } catch {
      self.error = adminText("siteAgents.saveError")
    }
  }
}

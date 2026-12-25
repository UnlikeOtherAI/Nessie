import AuthenticationServices
import NessieUI
import SwiftUI

/// The one first-connection permission picker for Google and Microsoft: a switch per
/// capability, Grant all, and Grant selected permissions, both starting the provider's
/// own consent in the system browser. A permission the operator has not approved for this
/// installation is shown but never requested. Mirrors the web's CapabilityPicker.
struct ClientsCapabilityPicker: View {
  let api: ChatAPI
  let provider: String
  /// Widen an existing connection instead of creating one (reconnect after an expired consent).
  let connectionId: String?
  let loginHint: String?
  let finished: (Bool) -> Void
  @Environment(\.webAuthenticationSession) private var browser
  @Environment(\.dismiss) private var dismiss
  @StateObject private var action = AccountsAction()
  @State private var providers: ChatValue = .null
  @State private var selected: Set<String>
  @State private var loaded = false

  init(api: ChatAPI, provider: String, connectionId: String? = nil, loginHint: String? = nil,
       preselected: [String]? = nil, finished: @escaping (Bool) -> Void) {
    self.api = api
    self.provider = provider
    self.connectionId = connectionId
    self.loginHint = loginHint
    self.finished = finished
    let offered = ClientsConnections.catalog(provider).filter { !$0.adminConsent }.map(\.id)
    let initial = preselected?.filter { offered.contains($0) } ?? offered
    _selected = State(initialValue: Set(initial))
  }

  private var capabilities: [ConnectionCapability] { ClientsConnections.catalog(provider) }
  private var grantable: [String] {
    capabilities.filter { ClientsConnections.approved(providers, provider, $0.id) }
      .map(\.id)
  }
  private var grantAll: [String] {
    ClientsConnections.selfGrantable(provider).map(\.id).filter { grantable.contains($0) }
  }
  private var grantSelected: [String] { selected.filter { grantable.contains($0) }.sorted() }
  private var serviceName: String { provider == "google" ? "Google" : "Microsoft" }

  private func start(_ ids: [String]) {
    guard !ids.isEmpty else { return }
    action.run {
      let state = UUID().uuidString.lowercased()
      let identity = ClientsConnections.appIdentity()
      let body = ClientsConnections.startBody(
        capabilities: ids, state: state, connectionId: connectionId, loginHint: loginHint)
      let result = try await api.get("/api/v1/comms/connections/" + provider + "/start", "POST", body)
      try Task.checkCancellation()
      guard api.isActive, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https",
        url.user == nil, url.password == nil else { throw URLError(.badURL) }
      let callback: URL
      do {
        callback = try await browser.authenticate(using: url, callbackURLScheme: identity.scheme)
      } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
        return
      }
      try Task.checkCancellation()
      let connected = ClientsConnections.validCallback(
        callback, scheme: identity.scheme, provider: provider, state: state)
      guard api.isActive else { return }
      if connected { finished(true) } else { action.error = connectionsText("page.callbackRetry") }
    }
  }

  var body: some View {
    Form {
      Section {
        if providers == .null && action.error == nil {
          ProgressView()
        } else if !ClientsConnections.offered(providers, provider) {
          Text(connectionsText("integrations.notConfigured", ["service": serviceName]))
        } else {
          ForEach(capabilities) { capability in
            Toggle(isOn: Binding(
              get: { selected.contains(capability.id) },
              set: { on in
                if on { selected.insert(capability.id) } else { selected.remove(capability.id) }
              })) {
                HStack(spacing: NessieSpace.s8) {
                  if provider == "google", let mark = googleCapabilityMark(capability.id) { NessieBrandMark(mark) }
                  Text(capability.label)
                }
              }
            .disabled(!ClientsConnections.approved(providers, provider, capability.id))
            VStack(alignment: .leading, spacing: 4) {
              Text(capability.detail).font(.footnote).foregroundStyle(.secondary)
              if !ClientsConnections.approved(providers, provider, capability.id) {
                Text(connectionsText("permissions.notEnabled")).font(.footnote).foregroundStyle(.secondary)
              }
            }
          }
          if provider == "microsoft" {
            Text(connectionsText("microsoftPage.adminApprovalNote")).font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
      }
      if let error = action.error { Section { Text(error).foregroundStyle(.red) } }
    }
    .disabled(action.busy)
    .overlay { if action.busy { ProgressView() } }
    .navigationTitle(connectionsText("permissions.title"))
    .safeAreaInset(edge: .bottom) {
      VStack(spacing: 10) {
        Button(connectionsText(provider == "google" ? "googlePage.grantAll" : "microsoftPage.grantAll")) {
          start(grantAll)
        }
        .buttonStyle(.borderedProminent)
        .disabled(action.busy || grantAll.isEmpty || !ClientsConnections.offered(providers, provider))
        Button(connectionsText("googlePage.grantSelected")) { start(grantSelected) }
          .buttonStyle(.bordered)
          .disabled(action.busy || grantSelected.isEmpty || !ClientsConnections.offered(providers, provider))
      }
      .padding()
      .background(.bar)
    }
    .task {
      guard providers == .null, !loaded else { return }
      loaded = true
      do { providers = try await api.get("/api/v1/comms/providers") }
      catch { if !Task.isCancelled { action.error = error.localizedDescription } }
    }
    .onDisappear { action.cancel() }
  }
}

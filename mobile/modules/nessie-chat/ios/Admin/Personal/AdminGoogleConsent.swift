import AuthenticationServices
import NessieUI
import SwiftUI

/// Runs a provider's sign-in in the system browser and returns once it came back to this app. False when
/// the person closed it. The return link carries no code or token, only that the connection was made.
@MainActor
func adminAuthorizeConsent(
  _ session: AdminSession, browser: WebAuthenticationSession, provider: String, capabilities: [String],
  connectionID: String? = nil, loginHint: String? = nil, transferID: String? = nil
) async throws -> Bool {
  let state = UUID().uuidString.lowercased()
  var body = ClientsConnections.startBody(
    capabilities: capabilities, state: state, connectionId: connectionID, loginHint: loginHint)
  if capabilities.isEmpty { body["capabilities"] = nil }
  if let transferID { body["mailboxTransferId"] = transferID }
  let result = try await session.post("/api/v1/comms/connections/" + provider + "/start", body)
  guard session.active, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https" else {
    throw URLError(.badURL)
  }
  let scheme = ClientsConnections.appIdentity().scheme
  let callback: URL
  do {
    callback = try await browser.authenticate(using: url, callbackURLScheme: scheme)
  } catch let closed as ASWebAuthenticationSessionError where closed.code == .canceledLogin {
    return false
  }
  guard ClientsConnections.validCallback(callback, scheme: scheme, provider: provider, state: state) else {
    throw URLError(.userAuthenticationRequired)
  }
  return true
}

/// The first-connection permission picker: a switch per Google permission, then the provider's consent.
struct AdminGoogleConsent: View {
  let session: AdminSession
  let onFinished: () -> Void
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()
  @State var excluded: Set<String> = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "providers", failure: adminText("settingsConnections.page.accountListError"),
        load: { try await session.get("/api/v1/comms/providers") }
      ) { providers in
        picker(providers)
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func picker(_ providers: ChatValue) -> some View {
    let catalog = ClientsConnections.selfGrantable("google").map(\.id)
    let approved = catalog.filter { ClientsConnections.approved(providers, "google", $0) }
    let selected = approved.filter { !excluded.contains($0) }.sorted()
    if ClientsConnections.offered(providers, "google") {
      NessieSection {
        ForEach(catalog, id: \.self) { capability in
          NessieSwitchRow(
            label(capability), detail: detail(capability),
            isOn: Binding(
              get: { approved.contains(capability) && !excluded.contains(capability) },
              set: { if $0 { excluded.remove(capability) } else { excluded.insert(capability) } }),
            isBusy: runner.isBusy,
            lockedReason: approved.contains(capability)
              ? nil : adminText("settingsConnections.permissions.notEnabled"))
        }
      }
      NessieButtonRow {
        NessieButton(
          adminText("settingsConnections.googlePage.grantAll"), variant: .primary, isLoading: runner.isBusy
        ) { start(approved.sorted()) }
        NessieButton(adminText("settingsConnections.googlePage.grantSelected")) { start(selected) }
      }
      .nessiePageMargin()
    } else {
      AdminPersonalHint(
        text: adminText("settingsConnections.integrations.notConfigured", ["service": "Google"]))
    }
  }

  private func label(_ capability: String) -> String {
    adminText("settingsConnections.googleCapability." + capability + ".label")
  }

  private func detail(_ capability: String) -> String {
    adminText("settingsConnections.googleCapability." + capability + ".description")
  }

  private func start(_ capabilities: [String]) {
    guard !capabilities.isEmpty else { return }
    runner.run("consent", failure: adminText("settingsConnections.google.startFailed"), reload: false) {
      if try await adminAuthorizeConsent(
        session, browser: browser, provider: "google", capabilities: capabilities) {
        onFinished()
      }
    }
  }
}

import AuthenticationServices
import NessieUI
import SwiftUI

private struct FamilySetupAccounts {
  let providers: ChatValue
  let accounts: [ChatValue]
  /// The accounts the server says may read their calendar.
  let withCalendar: Set<String>
  let mailboxes: [ChatValue]
}

/// Your email and calendar, for grown-ups: Google or Microsoft through their own consent, asking
/// for mail and the calendar at once, or another mailbox by its address and password.
struct FamilySetupEmail: View {
  let api: ChatAPI
  let userID: String

  @Environment(\.webAuthenticationSession) private var browser
  @State private var phase: NessieLoadPhase<FamilySetupAccounts> = .loading
  @State private var working = false
  @State private var problem: String?
  @State private var other = false
  @State private var attempt = 0

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { attempt += 1 }, content: { loaded in
      NessieSection {
        ForEach(["google", "microsoft"], id: \.self) { provider($0, loaded) }
        mailbox(loaded)
      }
      if let problem { FamilyRefusalLine(text: problem) }
      Text(familyHouseText("setup.email.private")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      if connected(loaded) { sharing(loaded) }
    })
    .task(id: attempt) { await load() }
    .nessieSheet(familyHouseText("setup.email.other.name"), isPresented: $other, size: .large) {
      FamilySetupMailbox(api: api) { _ in
        other = false
        attempt += 1
      }
    }
  }

  private func connected(_ loaded: FamilySetupAccounts) -> Bool {
    loaded.accounts.contains { $0["status"].text == "active" } || !loaded.mailboxes.isEmpty
  }

  @ViewBuilder private func sharing(_ loaded: FamilySetupAccounts) -> some View {
    let calendar = loaded.accounts.contains {
      $0["status"].text == "active" && loaded.withCalendar.contains($0.id)
    }
    if !calendar {
      Text(familyHouseText("setup.sharing.noCalendarYet")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    FamilyVisibilityChoice(api: api, setup: true)
  }

  @ViewBuilder private func provider(_ name: String, _ loaded: FamilySetupAccounts) -> some View {
    let account = loaded.accounts.first { $0["provider"].text == name }
    let title = familyHouseText("setup.email." + name + ".name")
    NessieListRow(
      title,
      subtitle: account?["externalUserId"].text ?? familyHouseText("setup.email." + name + ".detail"),
      meta: account?["status"].text == "active" ? familyHouseText("setup.email.connected") : nil,
      subtitleLines: 3)
    if let account, account["status"].text == "needs_reauthorization" {
      action(familyHouseText("setup.email.signInAgain")) { connect(name, account: account.id, ids: nil) }
    } else if let account,
      !loaded.withCalendar.contains(account.id) || account["healthReason"].text == "calendar_not_allowed" {
      action(familyHouseText("setup.email.allowCalendar")) {
        connect(name, account: account.id, ids: ["calendar.read", "calendar.write"])
      }
    } else if account == nil {
      if loaded.providers["providers"].items.contains(where: {
        $0["provider"].text == name && $0["available"].yes
      }) {
        action(
          familyHouseText("setup.email.connect"),
          label: familyHouseText("setup.email.connectNamed", ["name": title])
        ) { connect(name, account: nil, ids: ask(name, loaded.providers)) }
      } else {
        Text(familyHouseText("setup.email.notHere")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
    }
  }

  private func action(_ title: String, label: String? = nil, run: @escaping () -> Void) -> some View {
    NessieButton(title, action: run)
      .disabled(working)
      .accessibilityLabel(label ?? title)
      .nessiePageMargin()
  }

  @ViewBuilder private func mailbox(_ loaded: FamilySetupAccounts) -> some View {
    let addresses = loaded.mailboxes.map { $0["address"].text }
    NessieListRow(
      familyHouseText("setup.email.other.name"),
      subtitle: addresses.isEmpty
        ? familyHouseText("setup.email.other.detail") : addresses.joined(separator: ", "),
      subtitleLines: 4)
    action(familyHouseText(addresses.isEmpty ? "setup.email.connect" : "setup.email.other.another")) {
      other = true
    }
  }

  /// Mail and the calendar together, without what this installation has not had approved.
  private func ask(_ provider: String, _ providers: ChatValue) -> [String] {
    let wanted = provider == "google"
      ? ["gmail.read", "meet.create", "calendar.read", "calendar.write"]
      : ["mail.read", "calendar.read", "calendar.write"]
    return wanted.filter { ClientsConnections.approved(providers, provider, $0) }
  }

  @MainActor private func load() async {
    do {
      let providers = try await api.get("/api/v1/comms/providers", forceNetwork: true)
      let found = try await api.get("/api/v1/comms/connections", forceNetwork: true)
      let rows = found["connections"] == .null ? found.items : found["connections"].items
      let accounts = rows.filter {
        FamilyConsent.providers.contains($0["provider"].text) && $0["status"].text != "disconnected"
      }
      var calendar: Set<String> = []
      for account in accounts {
        let detail = try await api.get(
          "/api/v1/comms/connections/" + ClientsLink.segment(account.id), forceNetwork: true)
        if detail["capabilities"].items.contains(where: { $0.id == "calendar.read" && $0["granted"].yes }) {
          calendar.insert(account.id)
        }
      }
      let boxes = try await api.get("/api/v1/comms/mailbox-connections", forceNetwork: true)
      let own = (boxes["connections"] == .null ? boxes.items : boxes["connections"].items)
        .filter { $0["scope"].text == "user" && $0["ownerUserId"].text == userID }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(FamilySetupAccounts(
        providers: providers, accounts: accounts, withCalendar: calendar, mailboxes: own))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyHouseText("setup.email.loadFailed"))
    }
  }

  /// With no capability list, the server asks again for what the account already had.
  private func connect(_ provider: String, account: String?, ids: [String]?) {
    guard !working else { return }
    working = true
    problem = nil
    Task { @MainActor in
      defer { working = false }
      do {
        let done: Bool
        if let ids {
          done = try await consent(provider, ids: ids, account: account)
        } else {
          done = try await FamilyConsent.connect(
            api, browser: browser, provider: provider, connectionID: account, calendarOnly: false)
        }
        if done { attempt += 1 }
      } catch {
        guard api.isActive else { return }
        let refused = (error as? URLError)?.code == .userAuthenticationRequired
        problem = familyHouseText(refused ? "setup.email.notConnected" : "setup.email.startFailed")
      }
    }
  }

  /// False when the person closed the browser.
  @MainActor private func consent(_ provider: String, ids: [String], account: String?) async throws -> Bool {
    let state = UUID().uuidString.lowercased()
    let scheme = ClientsConnections.appIdentity().scheme
    let body = ClientsConnections.startBody(capabilities: ids, state: state, connectionId: account)
    let result = try await api.get("/api/v1/comms/connections/" + provider + "/start", "POST", body)
    guard api.isActive, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https" else {
      throw URLError(.badURL)
    }
    let callback: URL
    do {
      callback = try await browser.authenticate(using: url, callbackURLScheme: scheme)
    } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
      return false
    }
    guard api.isActive,
      ClientsConnections.validCallback(callback, scheme: scheme, provider: provider, state: state),
      // A valid answer can still say no: the provider or the person refused.
      URLComponents(url: callback, resolvingAgainstBaseURL: false)?
        .queryItems?.contains(where: { $0.name == "error" }) != true
    else { throw URLError(.userAuthenticationRequired) }
    return true
  }
}

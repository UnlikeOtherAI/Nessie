import AuthenticationServices
import SwiftUI

struct ClientsCalendarConnections: View {
  let api: ChatAPI
  let accounts: [ChatValue]
  let openAccount: (ChatValue) -> Void
  let changed: () -> Void
  @Environment(\.webAuthenticationSession) private var browser
  @State private var offered: [String] = []
  @State private var loaded = false
  @State private var working = false
  @State private var problem: String?

  var body: some View {
    Section(calendarText("yours.title")) {
      ForEach(accounts, id: \.id) { account in
        Button(account["account"].text) { openAccount(account) }
        let status = account["state"].text
        if let key = ["needs_permission": "yours.needsPermission", "needs_reauthorization": "yours.needsReconnect",
                      "unavailable": "yours.unavailable"][status] {
          Text(calendarText(key, ["account": account["account"].text]))
          if status != "unavailable" {
            Button(calendarText(status == "needs_permission" ? "yours.allowCalendar" : "yours.reconnect")) {
              connect(account["provider"].text, id: account.id)
            }
          }
        }
      }
      if accounts.isEmpty && loaded {
        Text(calendarText(offered.isEmpty ? "yours.noProvider" : "yours.notConnected"))
        ForEach(offered, id: \.self) { provider in
          Button(calendarText(provider == "google" ? "yours.connectGoogle" : "yours.connectMicrosoft")) { connect(provider) }
        }
      }
      if let problem { Text(problem).foregroundStyle(.red) }
      if !loaded && problem != nil { Button(calendarText("tryAgain")) { Task { await load() } } }
    }
    .disabled(working)
    .task { await load() }
  }
  @MainActor private func load() async {
    do {
      let result = try await api.get("/api/v1/comms/providers")
      offered = result["providers"].items.filter {
        $0["available"].yes && ["google", "microsoft"].contains($0["provider"].text)
      }.map { $0["provider"].text }
      loaded = true
      problem = nil
    } catch { if !Task.isCancelled { problem = calendarReason(error, loading: true) } }
  }
  private func connect(_ provider: String, id: String? = nil) {
    guard !working, ["google", "microsoft"].contains(provider) else { return }
    working = true
    Task { @MainActor in
      defer { working = false }
      do {
        let state = UUID().uuidString.lowercased()
        let schemes = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])?
          .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] } ?? []
        let family = schemes.contains("nessie-family")
        let scheme = family ? "nessie-family" : "nessie"
        var body: [String: Any] = ["capabilities": ["calendar.read"],
          "nativeReturn": ["app": family ? "family" : "nessie", "transport": "session", "state": state]]
        if let id { body["connectionId"] = id }
        let result = try await api.get("/api/v1/comms/connections/" + provider + "/start", "POST", body)
        guard api.isActive, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https" else {
          throw URLError(.badURL)
        }
        let callback = try await browser.authenticate(using: url, callbackURLScheme: scheme)
        let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false)
        guard api.isActive, callback.scheme == scheme, callback.host == "consent", callback.path == "/callback",
          callback.fragment == nil, parts?.queryItems?.first(where: { $0.name == "state" })?.value == state,
          parts?.queryItems?.first(where: { $0.name == "connected" })?.value == provider else {
          throw URLError(.userAuthenticationRequired)
        }
        problem = nil
        changed()
      } catch {
        if (error as NSError).domain != ASWebAuthenticationSessionError.errorDomain
          || (error as NSError).code != ASWebAuthenticationSessionError.canceledLogin.rawValue {
          problem = calendarReason(error)
        }
      }
    }
  }
}

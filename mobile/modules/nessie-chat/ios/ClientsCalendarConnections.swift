import AuthenticationServices
import NessieUI
import SwiftUI

/// The reader's own calendar accounts: which are read, and the way to connect one or give back a lost permission.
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
    NessieSection(calendarText("yours.title")) {
      ForEach(accounts, id: \.id, content: row)
      if accounts.isEmpty, loaded {
        PlanNote(calendarText(offered.isEmpty ? "yours.noProvider" : "yours.notConnected"))
          .padding(.vertical, NessieSpace.s12)
        ForEach(offered, id: \.self) { provider in
          NessieListRow(
            calendarText(provider == "google" ? "yours.connectGoogle" : "yours.connectMicrosoft"),
            leading: .icon(.link), accessory: .chevron
          ) { connect(provider) }
        }
      }
      if let problem {
        NessieErrorState(problem, layout: .inline, retry: loaded ? nil : { Task { await load() } })
      }
    }
    .disabled(working)
    .planTask(api) { await load() }
  }

  @ViewBuilder private func row(_ account: ChatValue) -> some View {
    let state = account["state"].text
    let said = ["needs_permission": "yours.needsPermission", "needs_reauthorization": "yours.needsReconnect",
                "unavailable": "yours.unavailable"][state]
    NessieListRow(
      account["account"].text, subtitle: said.map { calendarText($0, ["account": account["account"].text]) },
      leading: .icon(.calendar, tone: said == nil ? .neutral : .warning), accessory: .chevron, subtitleLines: 4
    ) { openAccount(account) }
    if said != nil, state != "unavailable" {
      NessieButton(
        calendarText(state == "needs_permission" ? "yours.allowCalendar" : "yours.reconnect"), size: .compact,
        isLoading: working
      ) { connect(account["provider"].text, id: account.id) }
        .padding(.bottom, NessieSpace.s8)
        .nessiePageMargin()
    }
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

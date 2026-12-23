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
    } catch { if !Task.isCancelled { problem = error.localizedDescription } }
  }
  private func connect(_ provider: String, id: String? = nil) {
    guard !working, ["google", "microsoft"].contains(provider) else { return }
    working = true
    Task { @MainActor in
      defer { working = false }
      do {
        try await CommsConsent.ask(
          api, browser: browser, provider: provider, connectionID: id, capabilities: ["calendar.read"])
        problem = nil
        changed()
      } catch {
        if !CommsConsent.cancelled(error) { problem = error.localizedDescription }
      }
    }
  }
}

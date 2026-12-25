import AuthenticationServices
import NessieUI
import SwiftUI

/// The person's own email and calendar: which accounts are connected and the consent flow to
/// connect one, sign in again or allow the calendar again (`ConnectionsCard.tsx`).
struct FamilyMeConnections: View {
  let api: ChatAPI
  let revision: Int

  private struct Loaded {
    let accounts: [ChatValue]
    let offered: [String]
  }

  @Environment(\.webAuthenticationSession) private var browser
  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var working = false
  @State private var failed = false
  @State private var attempt = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(familyHomeText("me.connections.title")) { rows }
      FamilyVisibilityChoice(api: api)
    }
    .task(id: [revision, attempt]) { await load() }
  }

  @ViewBuilder private var rows: some View {
    switch phase {
    case .loading:
      NessieSpinner(familyHomeText("me.connections.loading"))
    case .failed:
      NessieErrorState(familyHomeText("me.connections.loadFailed"), layout: .inline) { attempt += 1 }
    case .loaded(let loaded):
      ForEach(loaded.accounts, id: \.id) { account($0) }
      if loaded.accounts.isEmpty {
        NessieListRow(
          familyHomeText(loaded.offered.isEmpty ? "me.connections.noProvider" : "me.connections.none"),
          titleLines: 4)
      }
      ForEach(Array(loaded.offered.enumerated()), id: \.element) { index, provider in
        NessieButton(
          familyHomeText("me.connections.connect." + provider),
          variant: index == 0 && loaded.accounts.isEmpty ? .primary : .secondary, fullWidth: true
        ) { connect(provider, connectionID: nil, calendarOnly: false) }
        .disabled(working)
        .nessiePageMargin()
      }
      if failed { FamilyRefusalLine(text: familyHomeText("me.connections.startFailed")) }
    }
  }

  @ViewBuilder private func account(_ account: ChatValue) -> some View {
    let status = account["status"].text
    let provider = account["provider"].text
    let refused = status == "active" && account["healthReason"].text == "calendar_not_allowed"
    NessieListRow(
      account["externalUserId"].text,
      subtitle: familyHomeText(
        status != "active"
          ? "me.connections.needsSignIn"
          : refused ? "me.connections.calendarRefused" : "me.connections.connected." + provider),
      subtitleLines: 3)
    if status == "needs_reauthorization" {
      NessieLink(familyHomeText("me.connections.signInAgain")) {
        connect(provider, connectionID: account.id, calendarOnly: false)
      }
      .nessiePageMargin()
    } else if refused {
      NessieLink(familyHomeText("me.connections.allowCalendar")) {
        connect(provider, connectionID: account.id, calendarOnly: true)
      }
      .nessiePageMargin()
    }
  }

  @MainActor private func load() async {
    do {
      async let connections = api.get("/api/v1/comms/connections", forceNetwork: true)
      async let offered = FamilyConsent.offered(api)
      let found = try await connections
      let rows = found["connections"] == .null ? found.items : found["connections"].items
      let next = Loaded(
        accounts: rows.filter {
          FamilyConsent.providers.contains($0["provider"].text) && $0["status"].text != "disconnected"
        }, offered: try await offered)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(next)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed(familyHomeText("me.connections.loadFailed"))
    }
  }

  private func connect(_ provider: String, connectionID: String?, calendarOnly: Bool) {
    guard !working else { return }
    working = true
    failed = false
    Task { @MainActor in
      defer { working = false }
      do {
        if try await FamilyConsent.connect(
          api, browser: browser, provider: provider, connectionID: connectionID, calendarOnly: calendarOnly) {
          attempt += 1
        }
      } catch {
        failed = api.isActive
      }
    }
  }
}

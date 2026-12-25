import AuthenticationServices
import NessieUI
import SwiftUI

/// Calendar settings (`admin/src/family/calendar/CalendarSettings.tsx`): how the reader's own
/// calendar stands, the one next step when it needs one, and what the family sees of it.
struct FamilyCalendarSettingsSheet: View {
  let api: ChatAPI
  /// The reader's own connections, as the week reports them.
  let connections: [ChatValue]
  let changed: () -> Void
  let close: () -> Void

  @Environment(\.webAuthenticationSession) private var browser
  @State private var offered: [String] = []
  @State private var working = false
  @State private var failed = false

  var body: some View {
    NessieScreen(surface: .grouped) {
      Text(familyText("calendar.settings.title")).nessieText(.title, .ink).nessiePageMargin()
      ForEach(connections.filter { $0["state"].text == "connected" }, id: \.familyAccount) { connection in
        line(familyText("calendar.yours.connected", ["account": connection["account"].text]))
      }
      if connections.isEmpty && !offered.isEmpty {
        line(familyText("calendar.yours.notConnected"))
        ForEach(offered, id: \.self) { provider in
          action(
            familyText(provider == "google" ? "calendar.yours.connectGoogle" : "calendar.yours.connectMicrosoft")
          ) { connect(provider, connectionID: nil) }
        }
      }
      ForEach(connections.filter { $0["state"].text != "connected" }, id: \.familyAccount) { attention($0) }
      if failed { FamilyRefusalLine(text: familyHomeText("me.connections.startFailed")) }
      if !connections.isEmpty { FamilyVisibilityChoice(api: api, changed: changed) }
      NessieButton(familyText("calendar.entry.close"), variant: .plain, fullWidth: true, action: close)
        .nessiePageMargin()
    }
    .task { await load() }
  }

  private func line(_ text: String) -> some View {
    Text(text).nessieText(.body, .ink).nessiePageMargin()
  }

  private func action(_ title: String, run: @escaping () -> Void) -> some View {
    NessieButton(title, variant: .secondary, fullWidth: true, action: run)
      .disabled(working)
      .nessiePageMargin()
  }

  @ViewBuilder private func attention(_ connection: ChatValue) -> some View {
    let state = connection["state"].text
    let key = state == "needs_permission"
      ? "calendar.yours.needsPermission"
      : state == "needs_reauthorization" ? "calendar.yours.needsReconnect" : "calendar.yours.unavailable"
    line(familyText(key, ["account": connection["account"].text]))
    if state != "unavailable" {
      action(
        familyText(state == "needs_permission" ? "calendar.yours.allowCalendar" : "calendar.yours.reconnect")
      ) { connect(connection["provider"].text, connectionID: connection.id) }
    }
  }

  /// A provider list that cannot be read offers nothing to connect; what is connected still shows.
  @MainActor private func load() async {
    do {
      offered = try await FamilyConsent.offered(api)
    } catch {
      if !Task.isCancelled { offered = [] }
    }
  }

  private func connect(_ provider: String, connectionID: String?) {
    guard !working else { return }
    working = true
    failed = false
    Task { @MainActor in
      defer { working = false }
      do {
        if try await FamilyConsent.connect(
          api, browser: browser, provider: provider, connectionID: connectionID, calendarOnly: true) {
          changed()
          close()
        }
      } catch {
        failed = api.isActive
      }
    }
  }
}

private extension ChatValue {
  var familyAccount: String { self["id"].text }
}

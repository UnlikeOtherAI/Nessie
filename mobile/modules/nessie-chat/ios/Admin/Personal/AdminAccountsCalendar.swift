import AuthenticationServices
import NessieUI
import SwiftUI

private let adminVisibilityKey = "calendar.teamVisibility"
private let adminVisibilities = ["guests", "everything", "busy", "nothing"]

/// What teammates see of the person's calendar in the team's week.
struct AdminAccountsCalendar: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSectionHeader(adminText("settingsConnections.calendarSharing.title"))
      AdminPersonalHint(text: adminText("settingsConnections.calendarSharing.description"))
      AdminPersonalLoad(
        key: "visibility-\(runner.version)",
        load: { try await session.get(adminScopedSettingsPath([adminVisibilityKey])) }
      ) { data in
        choices(adminSetting(data, adminVisibilityKey)["value"])
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func choices(_ stored: ChatValue) -> some View {
    let raw = stored.text
    let current = stored == .null ? "busy" : (adminVisibilities.contains(raw) ? raw : "nothing")
    return NessieSection {
      ForEach(adminVisibilities, id: \.self) { value in
        NessieChoiceRow(name(value), detail: hint(value), isSelected: current == value) { save(value) }
      }
      NessieListRow(
        adminText("settingsConnections.calendarSharing.openTeamCalendar"), accessory: .chevron
      ) { session.open("/calendar?tab=team") }
    }
  }

  private func name(_ value: String) -> String {
    adminText("settingsConnections.calendarSharing." + value)
  }

  private func hint(_ value: String) -> String {
    adminText("settingsConnections.calendarSharing." + value + "Help")
  }

  private func save(_ value: String) {
    runner.run(failure: adminText("settingsConnections.calendarSharing.saveFailed")) {
      try await session.put(
        "/api/v1/workflows/settings/scoped/" + adminSegment(adminVisibilityKey),
        ["scope": "user", "locked": false, "value": value])
    }
  }
}

private struct AdminCalendarAsk: Identifiable {
  let id: String
  let connectionID: String
  let provider: String
  let title: String
  let detail: String
  let capabilities: [String]
}

private func adminMicrosoftScopes(_ connection: ChatValue) -> Set<String> {
  let prefix = "https://graph.microsoft.com/"
  return Set(connection["grantedScopes"].items.map { scope -> String in
    let lower = scope.text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return lower.hasPrefix(prefix) ? String(lower.dropFirst(prefix.count)) : lower
  })
}

private func adminCalendarAsks(_ connections: [ChatValue]) -> [AdminCalendarAsk] {
  var asks: [AdminCalendarAsk] = []
  for connection in connections where connection["status"].text != "disconnected" {
    let provider = connection["provider"].text
    let account = ["account": connection["externalUserId"].text]
    let allow = adminText("settingsConnections.calendarSharing.allowCalendar")
    let identifier = connection["id"].text
    let scopes = adminMicrosoftScopes(connection)
    let canWrite = scopes.contains("calendars.readwrite")
    let canRead = canWrite || scopes.contains("calendars.read")
    if provider == "microsoft" && !canRead {
      asks.append(AdminCalendarAsk(
        id: "needs-" + identifier, connectionID: identifier, provider: provider, title: allow,
        detail: adminText("settingsConnections.calendarSharing.microsoftNeedsCalendar", account),
        capabilities: ["calendar.read"]))
    }
    if (provider == "google" || provider == "microsoft")
      && connection["healthReason"].text == "calendar_not_allowed" {
      asks.append(AdminCalendarAsk(
        id: "refused-" + identifier, connectionID: identifier, provider: provider, title: allow,
        detail: adminText("settingsConnections.calendarSharing.calendarRefused", account),
        capabilities: ["calendar.read"]))
    }
    if provider == "microsoft" && canRead && !canWrite {
      asks.append(AdminCalendarAsk(
        id: "changes-" + identifier, connectionID: identifier, provider: provider,
        title: adminText("settingsConnections.calendarSharing.allowChanges"),
        detail: adminText("settingsConnections.calendarSharing.microsoftReadOnly", account),
        capabilities: ["calendar.read", "calendar.write"]))
    }
  }
  return asks
}

/// The one step a connected account still needs before its calendar can be read or changed.
struct AdminAccountsCalendarAccess: View {
  let session: AdminSession
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    AdminPersonalLoad(
      key: "calendar-access-\(runner.version)",
      failure: adminText("settingsConnections.page.accountListError"),
      load: { try await session.get("/api/v1/comms/connections") }
    ) { data in
      asks(adminCalendarAsks(data["connections"].items))
    }
  }

  private func asks(_ rows: [AdminCalendarAsk]) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      AdminPersonalProblem(message: runner.error)
      if !rows.isEmpty {
        NessieSection {
          ForEach(rows) { ask in
            NessieListRow(ask.title, subtitle: ask.detail, leading: .icon(.key), subtitleLines: 4) {
              connect(ask)
            }
          }
        }
      }
    }
  }

  private func connect(_ ask: AdminCalendarAsk) {
    runner.run(failure: adminText("settingsConnections.page.callbackRetry")) {
      _ = try await adminAuthorizeConsent(
        session, browser: browser, provider: ask.provider, capabilities: ask.capabilities,
        connectionID: ask.connectionID)
    }
  }
}

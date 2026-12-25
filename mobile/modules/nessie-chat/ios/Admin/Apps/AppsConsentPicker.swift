import NessieUI
import SwiftUI

/// The permissions asked of Google or Microsoft, chosen before the provider's own sign-in opens.
struct AppsConsentPicker: View {
  let session: AdminSession
  let provider: String

  static let google = [
    "gmail.read", "gmail.compose", "gmail.send", "gmail.modify", "calendar.read", "calendar.freebusy",
    "calendar.write", "meet.create", "contacts.read", "drive.read", "docs.read", "docs.write", "sheets.read",
    "sheets.write", "slides.read",
  ]
  static let microsoft = [
    "mail.read", "mail.write", "mail.send", "calendar.read", "calendar.write", "teams.teams.read",
    "teams.channels.read", "teams.channels.send", "teams.chats.read", "teams.chats.send",
    "teams.meetings.create", "onedrive.read", "sharepoint.read", "excel.write",
  ]
  /// The one permission only an organisation's administrator can grant.
  static let adminOnly = "teams.channels.read"

  @State private var selected: Set<String> = []
  @State private var started = false
  @StateObject private var write = AppsWrite()

  private var isGoogle: Bool { provider == "google" }
  private var all: [String] {
    isGoogle ? Self.google : Self.microsoft.filter { $0 != Self.adminOnly }
  }
  private var service: String {
    isGoogle ? adminText("settingsConnections.googlePage.title") : "Microsoft"
  }

  var body: some View {
    AppsRead(
      session, key: "consent-\(provider)", fallback: adminText("settingsConnections.page.accountListError")
    ) {
      try await session.get("/api/v1/comms/providers")
    } content: { data, _ in
      content(data["providers"].items.first { $0["provider"].text == provider } ?? .null)
    }
    .task {
      guard !started else { return }
      started = true
      selected = Set(all)
    }
  }

  /// Whether the installation's operator has approved this permission for the provider's sign-in.
  static func approved(_ entry: ChatValue, _ id: String) -> Bool {
    if case .array = entry["approvedCapabilities"] {
      return entry["approvedCapabilities"].appsStrings.contains(id)
    }
    return true
  }

  static func label(_ provider: String, _ id: String) -> String {
    provider == "google"
      ? adminText("settingsConnections.googleCapability.\(id).label")
      : adminText("settingsConnections.microsoftCapability.\(id).label")
  }

  static func detail(_ provider: String, _ id: String) -> String {
    provider == "google"
      ? adminText("settingsConnections.googleCapability.\(id).description")
      : adminText("settingsConnections.microsoftCapability.\(id).description")
  }

  @ViewBuilder private func content(_ entry: ChatValue) -> some View {
    let available = entry["available"].yes
    let granted = all.filter { Self.approved(entry, $0) }
    let subset = (isGoogle ? Self.google : Self.microsoft).filter {
      selected.contains($0) && Self.approved(entry, $0)
    }
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !available {
        NessieNotice(adminText("settingsConnections.integrations.notConfigured", ["service": service]))
          .nessiePageMargin()
      }
      NessieSection(adminText("settingsConnections.permissions.title")) {
        ForEach(isGoogle ? Self.google : Self.microsoft, id: \.self) { id in
          let allowed = Self.approved(entry, id)
          let notes = [
            Self.detail(provider, id),
            id == Self.adminOnly && !isGoogle
              ? adminText("settingsConnections.microsoftPage.adminApproval") : nil,
            allowed ? nil : adminText("settingsConnections.permissions.notEnabled"),
          ]
          NessieSwitchRow(
            Self.label(provider, id), detail: notes.compactMap { $0 }.joined(separator: "\n"),
            isOn: Binding(
              get: { allowed && selected.contains(id) },
              set: { on in
                if on { selected.insert(id) } else { selected.remove(id) }
              })
          )
          .disabled(!allowed || !available || write.busy)
        }
      }
      if !isGoogle { AppsProse(text: adminText("settingsConnections.microsoftPage.adminApprovalNote")) }
      AppsFailure(message: write.failure)
      AppsAction(
        title: write.busy
          ? adminText("settingsConnections.google.opening")
          : isGoogle
            ? adminText("settingsConnections.googlePage.grantAll")
            : adminText("settingsConnections.microsoftPage.grantAll"),
        variant: .primary, disabled: !available || write.busy || granted.isEmpty
      ) { connect(granted) }
      AppsAction(
        title: adminText("settingsConnections.googlePage.grantSelected"),
        disabled: !available || write.busy || subset.isEmpty
      ) { connect(subset) }
    }
  }

  private func connect(_ ids: [String]) {
    let failed = isGoogle
      ? adminText("settingsConnections.google.startFailed")
      : adminText("settingsConnections.integrations.connectFailed", ["service": service])
    write.run(session, fallback: failed) {
      let answer = try await session.post(
        "/api/v1/comms/connections/\(provider)/start", ["capabilities": ids])
      session.openExternal(answer["authorizeUrl"].text)
    }
  }
}

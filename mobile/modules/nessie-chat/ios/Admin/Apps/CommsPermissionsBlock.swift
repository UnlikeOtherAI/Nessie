import NessieUI
import SwiftUI

/// What the account lets agents do: granted at the provider, declined there, or blocked here.
struct CommsPermissionsBlock: View {
  let session: AdminSession
  let provider: String
  let connectionID: String
  let onChanged: () -> Void

  @State private var rows: [ChatValue]
  @State private var approval: ChatValue?
  @StateObject private var write = AppsWrite()

  init(
    session: AdminSession, provider: String, connectionID: String, capabilities: [ChatValue],
    onChanged: @escaping () -> Void
  ) {
    self.session = session
    self.provider = provider
    self.connectionID = connectionID
    self.onChanged = onChanged
    _rows = State(initialValue: capabilities)
  }

  private var microsoft: Bool { provider == "microsoft" }
  private var blocked: [String] { rows.filter { $0["blocked"].yes }.map(\.id) }

  private func approved(_ id: String) -> Bool {
    guard let approval else { return false }
    return AppsConsentPicker.approved(approval, id)
  }

  private var all: [String] {
    let catalogue = microsoft
      ? AppsConsentPicker.microsoft.filter { $0 != AppsConsentPicker.adminOnly }
      : AppsConsentPicker.google
    return catalogue.filter { approved($0) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      AppsProse(text: adminText("settingsConnections.permissions.description"))
      AppsAction(
        title: write.busy
          ? adminText("settingsConnections.google.opening")
          : microsoft
            ? adminText("settingsConnections.microsoftPage.grantAll")
            : adminText("settingsConnections.googlePage.grantAll"),
        variant: .primary, disabled: write.busy || all.isEmpty
      ) { request(all) }
      if !blocked.isEmpty {
        NessieNotice(
          microsoft
            ? adminText("settingsConnections.microsoftPage.localBlocks")
            : adminText("settingsConnections.googlePage.localBlocks")
        )
        .nessiePageMargin()
      }
      AppsFailure(message: write.failure)
      ForEach(rows, id: \.id) { row($0) }
    }
    .task {
      let data = try? await session.get("/api/v1/comms/providers")
      approval = data?["providers"].items.first { $0["provider"].text == provider }
    }
  }

  private func riskLabel(_ risk: String) -> String {
    switch risk {
    case "write": return adminText("settingsConnections.permissions.write")
    case "send": return adminText("settingsConnections.permissions.send")
    default: return adminText("settingsConnections.permissions.read")
    }
  }

  @ViewBuilder private func row(_ capability: ChatValue) -> some View {
    let id = capability.id
    let granted = capability["granted"].yes
    let isBlocked = capability["blocked"].yes
    let declined = capability["declined"].yes
    let available = approved(id)
    let declinedWord = microsoft
      ? adminText("settingsConnections.microsoftPage.declined")
      : adminText("settingsConnections.permissions.declined")
    let meta: [String?] = [
      riskLabel(capability["risk"].text),
      granted && !isBlocked ? adminText("settingsConnections.permissions.granted") : nil,
      isBlocked ? adminText("settingsConnections.permissions.blockedHere") : nil,
      declined ? declinedWord : nil,
      available ? nil : adminText("settingsConnections.permissions.notAvailable"),
    ]
    let notes: [String?] = [
      AppsConsentPicker.detail(provider, id),
      available ? nil : adminText("settingsConnections.permissions.notEnabled"),
      capability["adminConsent"].yes && !granted
        ? adminText("settingsConnections.microsoftPage.adminApproval") : nil,
    ]
    NessieSection {
      NessieListRow(
        AppsConsentPicker.label(provider, id), subtitle: notes.compactMap { $0 }.joined(separator: "\n"),
        meta: AppsText.join(meta), titleLines: 3, subtitleLines: 10)
    }
    if available {
      if granted {
        AppsAction(
          title: isBlocked
            ? adminText("settingsConnections.permissions.unblock")
            : adminText("settingsConnections.permissions.block"),
          disabled: write.busy
        ) { toggle(id, isBlocked: isBlocked) }
      } else {
        AppsAction(
          title: declined
            ? adminText("settingsConnections.permissions.askAgain")
            : adminText("settingsConnections.permissions.grant"),
          disabled: write.busy
        ) { request([id]) }
      }
    }
  }

  private func request(_ selection: [String]) {
    let ids = selection.filter { approved($0) }
    guard !ids.isEmpty else { return }
    write.run(session, fallback: adminText("settingsConnections.permissions.requestError")) {
      let answer = try await session.post(
        "/api/v1/comms/connections/\(provider)/start",
        ["connectionId": connectionID, "capabilities": ids])
      session.openExternal(answer["authorizeUrl"].text)
    }
  }

  private func toggle(_ id: String, isBlocked: Bool) {
    let next = isBlocked ? blocked.filter { $0 != id } : blocked + [id]
    write.run(session, fallback: adminText("settingsConnections.permissions.requestError")) {
      let answer = try await session.patch(
        "/api/v1/comms/connections/\(adminSegment(connectionID))/capabilities",
        ["disabledCapabilities": next])
      if !answer["capabilities"].items.isEmpty { rows = answer["capabilities"].items }
      onChanged()
    }
  }
}

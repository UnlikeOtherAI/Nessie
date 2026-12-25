import AuthenticationServices
import NessieUI
import SwiftUI

/// What each permission of a Google or Microsoft account lets agents do, with grant and block controls.
struct AdminConnectionPermissions: View {
  let session: AdminSession
  let row: ChatValue
  let capabilities: [ChatValue]
  let providers: ChatValue
  @ObservedObject var runner: AdminPersonalRunner
  @Environment(\.webAuthenticationSession) var browser

  private var provider: String { row["provider"].text }
  private var microsoft: Bool { provider == "microsoft" }
  private var blocked: [String] { capabilities.filter { $0["blocked"].yes }.map(\.id) }

  private func approved(_ capability: String) -> Bool {
    ClientsConnections.approved(providers, provider, capability)
  }

  var body: some View {
    let grantable = ClientsConnections.selfGrantable(provider).map(\.id).filter(approved)
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settingsConnections.permissions.description"))
      NessieButtonRow {
        NessieButton(grantAllTitle, variant: .primary, isLoading: runner.busy == "grant") {
          request(grantable)
        }
        .disabled(grantable.isEmpty)
      }
      .nessiePageMargin()
      if !blocked.isEmpty {
        NessieNotice(
          microsoft
            ? adminText("settingsConnections.microsoftPage.localBlocks")
            : adminText("settingsConnections.googlePage.localBlocks")
        )
        .nessiePageMargin()
      }
      AdminPersonalProblem(message: runner.error)
      ForEach(capabilities, id: \.id) { capability in
        card(capability)
      }
    }
  }

  private var grantAllTitle: String {
    microsoft
      ? adminText("settingsConnections.microsoftPage.grantAll")
      : adminText("settingsConnections.googlePage.grantAll")
  }

  private func label(_ id: String) -> String {
    microsoft
      ? adminText("settingsConnections.microsoftCapability." + id + ".label")
      : adminText("settingsConnections.googleCapability." + id + ".label")
  }

  private func explanation(_ id: String) -> String {
    microsoft
      ? adminText("settingsConnections.microsoftCapability." + id + ".description")
      : adminText("settingsConnections.googleCapability." + id + ".description")
  }

  private func risk(_ value: String) -> String {
    switch value {
    case "write": return adminText("settingsConnections.permissions.write")
    case "send": return adminText("settingsConnections.permissions.send")
    default: return adminText("settingsConnections.permissions.read")
    }
  }

  private func meta(_ capability: ChatValue) -> String {
    var words = [risk(capability["risk"].text)]
    if capability["granted"].yes && !capability["blocked"].yes {
      words.append(adminText("settingsConnections.permissions.granted"))
    }
    if capability["blocked"].yes {
      words.append(adminText("settingsConnections.permissions.blockedHere"))
    }
    if capability["declined"].yes {
      words.append(
        microsoft
          ? adminText("settingsConnections.microsoftPage.declined")
          : adminText("settingsConnections.permissions.declined"))
    }
    if !approved(capability.id) { words.append(adminText("settingsConnections.permissions.notAvailable")) }
    return words.joined(separator: " · ")
  }

  private func detail(_ capability: ChatValue) -> String {
    var lines = [meta(capability), explanation(capability.id)]
    if !approved(capability.id) { lines.append(adminText("settingsConnections.permissions.notEnabled")) }
    if capability["adminConsent"].yes && !capability["granted"].yes {
      lines.append(adminText("settingsConnections.microsoftPage.adminApproval"))
    }
    return lines.joined(separator: "\n")
  }

  @ViewBuilder private func card(_ capability: ChatValue) -> some View {
    NessieSection {
      NessieListRow(label(capability.id), subtitle: detail(capability), titleLines: 2, subtitleLines: 10)
      if approved(capability.id) { control(capability) }
    }
  }

  @ViewBuilder private func control(_ capability: ChatValue) -> some View {
    if capability["granted"].yes {
      NessieListRow(
        capability["blocked"].yes
          ? adminText("settingsConnections.permissions.unblock")
          : adminText("settingsConnections.permissions.block"),
        leading: .icon(.lock)
      ) { toggleBlock(capability) }
    } else {
      NessieListRow(
        capability["declined"].yes
          ? adminText("settingsConnections.permissions.askAgain")
          : adminText("settingsConnections.permissions.grant"),
        leading: .icon(.key)
      ) { request([capability.id]) }
    }
  }

  private func toggleBlock(_ capability: ChatValue) {
    let next = capability["blocked"].yes
      ? blocked.filter { $0 != capability.id } : blocked + [capability.id]
    runner.run(failure: adminText("settingsConnections.permissions.requestError")) {
      _ = try await session.patch(
        "/api/v1/comms/connections/" + adminSegment(row.id) + "/capabilities",
        ["disabledCapabilities": next])
    }
  }

  private func request(_ selection: [String]) {
    let ids = selection.filter(approved)
    guard !ids.isEmpty else { return }
    runner.run("grant", failure: adminText("settingsConnections.permissions.requestError")) {
      _ = try await adminAuthorizeConsent(
        session, browser: browser, provider: provider, capabilities: ids, connectionID: row.id)
    }
  }
}

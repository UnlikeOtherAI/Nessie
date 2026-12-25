import AuthenticationServices
import NessieUI
import SwiftUI

/// The controls of one account's own kind, plus sharing a private mailbox with the team.
struct AdminAccountControls: View {
  let session: AdminSession
  let facts: AdminAccountFacts
  let home: AdminAccountHome
  @State var reviewPermissions = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if facts.shareable {
        AdminAccountShare(session: session, facts: facts) { reviewPermissions = true }
      }
      controls
    }
  }

  private var listPath: String {
    adminPersonalPath(session, home == .google ? "google" : "accounts")
  }

  private func gone() {
    session.open(listPath)
  }

  @ViewBuilder private var controls: some View {
    switch facts.kind {
    case "comms":
      AdminAccountConnection(
        session: session, connectionID: facts.recordID, reviewPermissions: $reviewPermissions)
    case "tickets":
      AdminAccountTicketControls(session: session, connectionID: facts.recordID) { gone() }
    case "ai-plan":
      AdminAccountPlan(session: session, subscriptionID: facts.recordID) { gone() }
    case "mailbox":
      AdminAccountMailbox(
        session: session, connectionID: facts.recordID,
        canManage: facts.account["agents"]["canManage"].yes
      ) { gone() }
    case "browser":
      AdminBrowserHome(session: session)
    case "app":
      appRow
    default:
      EmptyView()
    }
  }

  private var appRow: some View {
    NessieSection {
      NessieListRow(
        adminText(
          "settingsConnections.accountPage.open", ["name": facts.account["serviceName"].text]),
        subtitle: adminText("settingsConnections.accountPage.connectedPersonal"), accessory: .chevron,
        subtitleLines: 4
      ) { session.open("/admin/apps/" + adminSegment(facts.account["service"].text) + "?tab=accounts") }
    }
  }
}

/// A project-board account: sign in again, or remove it.
struct AdminAccountTicketControls: View {
  let session: AdminSession
  let connectionID: String
  let onGone: () -> Void
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()
  @State var removing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      AdminPersonalLoad(
        key: "tickets-\(connectionID)-\(runner.version)",
        failure: adminText("settingsConnections.accountPage.loadError"),
        load: { try await session.get("/api/v1/tasks/board-sources/connections") }
      ) { data in
        if let row = data.items.first(where: { $0.id == connectionID && $0["isOwnedByViewer"].yes }) {
          actions(row)
        }
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func actions(_ row: ChatValue) -> some View {
    let provider = row["provider"].text
    return NessieButtonRow {
      if row["authMethod"].text == "oauth" {
        NessieButton(
          adminText("settingsConnections.projectTools.reconnect"), icon: .refresh, isLoading: runner.isBusy
        ) { reconnect(provider) }
      }
      NessieButton(adminText("settingsConnections.projectTools.remove"), destructive: true) {
        removing = true
      }
    }
    .nessiePageMargin()
    .nessieConfirm(
      adminText(
        "settingsConnections.projectTools.removeTitle", ["provider": adminBoardProviderName(provider)]),
      isPresented: $removing, message: adminText("settingsConnections.projectTools.removeBody"),
      confirmTitle: adminText("settingsConnections.projectTools.remove"),
      cancelTitle: adminText("common.cancel"), destructive: true
    ) { remove() }
  }

  private func reconnect(_ provider: String) {
    runner.run(failure: adminText("settingsConnections.projectTools.connectError")) {
      _ = try await adminAuthorizeBoard(
        session, browser: browser, provider: provider, connectionID: connectionID)
    }
  }

  private func remove() {
    runner.run(failure: adminText("settingsConnections.projectTools.removeError"), reload: false) {
      _ = try await session.delete(
        "/api/v1/tasks/board-sources/connections/" + adminSegment(connectionID))
      onGone()
    }
  }
}

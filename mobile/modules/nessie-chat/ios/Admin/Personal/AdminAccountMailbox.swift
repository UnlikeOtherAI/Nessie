import NessieUI
import SwiftUI

private let adminMailboxPath = "/api/v1/comms/mailbox-connections"

/// A password mailbox: open it, edit and test its sign-in, hand it over or disconnect it.
struct AdminAccountMailbox: View {
  let session: AdminSession
  let connectionID: String
  let canManage: Bool
  let onGone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var editing = false
  @State var disconnecting = false
  @State var tested = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "mailbox-\(connectionID)-\(runner.version)",
        failure: adminText("settingsConnections.accountPage.loadError"),
        load: { try await session.get(adminMailboxPath) }
      ) { data in
        if let row = data["connections"].items.first(where: { $0.id == connectionID }) {
          mailbox(row)
        }
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func mailbox(_ row: ChatValue) -> some View {
    AdminPersonalHint(
      text: adminText(
        "settingsConnections.mailboxAccountControls.live", ["address": row["address"].text]))
    if row["status"].text == "active" {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.mailboxAccountControls.openMail"), leading: .icon(.mail),
          accessory: .chevron
        ) { session.open("/mail/mailbox/" + adminSegment(connectionID)) }
      }
    }
    if canManage {
      manage(row)
      if row["scope"].text == "user" {
        AdminAccountMailTransfer(
          session: session, connectionID: connectionID, address: row["address"].text, gmail: false,
          onTransferred: onGone)
      }
    }
  }

  @ViewBuilder private func manage(_ row: ChatValue) -> some View {
    NessieButtonRow {
      NessieButton(adminText("mailConnections.edit.button"), icon: .pencil) { editing = true }
      NessieButton(
        adminText("settingsConnections.mailboxAccountControls.test"), isLoading: runner.busy == "test"
      ) { test() }
      NessieButton(
        adminText("settingsConnections.mailboxAccountControls.disconnect"), destructive: true
      ) { disconnecting = true }
    }
    .nessiePageMargin()
    .nessieConfirm(
      adminText(
        "settingsConnections.mailboxAccountControls.disconnectTitle", ["name": row["label"].text]),
      isPresented: $disconnecting, message: warning(row),
      confirmTitle: adminText("settingsConnections.mailboxAccountControls.disconnect"),
      cancelTitle: adminText("common.cancel"), destructive: true
    ) { disconnect() }
    .nessieSheet(adminText("mailConnections.edit.title"), isPresented: $editing, size: .large) {
      AdminMailboxEditor(session: session, connectionID: connectionID) {
        editing = false
        runner.refresh()
      }
    }
    if !tested.isEmpty {
      NessieNotice(tested)
        .nessiePageMargin()
    }
  }

  private func warning(_ row: ChatValue) -> String {
    row["scope"].text == "team"
      ? adminText("settingsConnections.mailboxAccountControls.teamDisconnect")
      : adminText("settingsConnections.mailboxAccountControls.userDisconnect")
  }

  private func test() {
    tested = ""
    runner.run(
      "test", failure: adminText("settingsConnections.mailboxAccountControls.testFailed"), reload: false
    ) {
      let result = try await session.post(adminMailboxPath + "/" + adminSegment(connectionID) + "/test")
      tested = result["detail"].text
    }
  }

  private func disconnect() {
    runner.run(
      failure: adminText("settingsConnections.mailboxAccountControls.disconnectFailed"), reload: false
    ) {
      _ = try await session.delete(adminMailboxPath + "/" + adminSegment(connectionID))
      onGone()
    }
  }
}

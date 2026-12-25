import NessieUI
import SwiftUI

/// A connected IMAP mailbox: reading it, editing, testing, disconnecting and handing it on.
struct MailboxSettingsBlock: View {
  let session: AdminSession
  let connectionID: String
  let canManage: Bool
  let onGone: () -> Void

  @State private var editing = false
  @State private var disconnecting = false
  @State private var tested: String?
  @State private var testFailed = false
  @State private var testing = false
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var path: String { "/api/v1/comms/mailbox-connections/\(adminSegment(connectionID))" }

  var body: some View {
    AppsRead(
      session, key: "mailbox-\(connectionID)-\(turn)",
      fallback: adminText("settingsConnections.accountPage.loadError")
    ) {
      try await session.get("/api/v1/comms/mailbox-connections")
    } content: { data, _ in
      if let row = data["connections"].items.first(where: { $0.id == connectionID }) {
        content(row)
      }
    }
  }

  private func content(_ row: ChatValue) -> some View {
    let disconnect = adminText("settingsConnections.mailboxAccountControls.disconnect")
    let team = row["scope"].text == "team"
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(
        adminText("settingsConnections.mailboxAccountControls.live", ["address": row["address"].text])
      )
      .nessiePageMargin()
      if row["status"].text == "active" {
        NessieSection {
          NessieListRow(
            adminText("settingsConnections.mailboxAccountControls.openMail"), accessory: .chevron
          ) {
            session.open("/mail/mailbox/\(adminSegment(connectionID))")
          }
        }
      }
      if canManage { manage(disconnect) }
      if canManage && row["scope"].text == "user" {
        AccountTransferForm(
          session: session, sourceID: connectionID, gmail: false, address: row["address"].text,
          onTransferred: onGone)
      }
    }
    .nessieConfirm(
      adminText(
        "settingsConnections.mailboxAccountControls.disconnectTitle", ["name": row["label"].text]),
      isPresented: $disconnecting,
      message: team
        ? adminText("settingsConnections.mailboxAccountControls.teamDisconnect")
        : adminText("settingsConnections.mailboxAccountControls.userDisconnect"),
      confirmTitle: disconnect, cancelTitle: adminText("common.cancel")
    ) { remove() }
    .nessieSheet(adminText("mailConnections.edit.title"), isPresented: $editing, size: .large) {
      if editing {
        MailboxEditForm(session: session, connectionID: connectionID) {
          editing = false
          turn += 1
        }
      }
    }
  }

  @ViewBuilder private func manage(_ disconnect: String) -> some View {
    AppsAction(title: adminText("mailConnections.edit.button")) { editing = true }
    AppsAction(
      title: testing
        ? adminText("settingsConnections.mailboxAccountControls.testing")
        : adminText("settingsConnections.mailboxAccountControls.test"),
      disabled: testing, action: test)
    if testFailed {
      AppsFailure(message: adminText("settingsConnections.mailboxAccountControls.testFailed"))
    }
    if let tested { NessieNotice(tested).nessiePageMargin() }
    AppsFailure(message: write.failure)
    AppsAction(title: disconnect, destructive: true, disabled: write.busy) { disconnecting = true }
  }

  private func test() {
    testing = true
    testFailed = false
    tested = nil
    Task {
      do {
        let answer = try await session.post("\(path)/test")
        tested = answer["detail"].appsText
      } catch {
        testFailed = true
      }
      testing = false
    }
  }

  private func remove() {
    let fallback = adminText("settingsConnections.mailboxAccountControls.disconnectFailed")
    write.run(session, fallback: fallback) {
      do {
        try await session.delete(path)
      } catch {
        throw ChatFailure(message: fallback)
      }
      onGone()
    }
  }
}

import AuthenticationServices
import NessieUI
import SwiftUI

/// The Gmail hand-over part: requests already in flight, else the form that starts one.
struct AdminAccountGoogleTransfer: View {
  let session: AdminSession
  let facts: AdminAccountFacts
  let onDone: () -> Void
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "transfer-requests-\(runner.version)",
        failure: adminText("settingsConnections.mailboxTransfer.failed"),
        load: { try await session.get("/api/v1/comms/google/transfers") }
      ) { data in
        requests(data["transfers"].items.filter { $0["sourceId"].text == facts.recordID })
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func requests(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      AdminMailTransferForm(
        session: session, connectionID: facts.recordID, gmail: true
      ) { runner.refresh() }
    }
    ForEach(rows, id: \.id) { row in
      NessieNotice(message(row)) {
        NessieButtonRow {
          if row["incoming"].yes {
            NessieButton(adminText("settingsConnections.mailboxTransfer.accept"), variant: .primary) {
              accept(row.id)
            }
          }
          NessieButton(
            row["incoming"].yes
              ? adminText("settingsConnections.mailboxTransfer.decline")
              : adminText("settingsConnections.mailboxTransfer.cancelRequest")
          ) { decline(row.id) }
        }
      }
      .nessiePageMargin()
      .disabled(runner.isBusy)
    }
  }

  private func message(_ row: ChatValue) -> String {
    let values = ["address": row["address"].text]
    return row["incoming"].yes
      ? adminText("settingsConnections.mailboxTransfer.incoming", values)
      : adminText("settingsConnections.mailboxTransfer.waiting", values)
  }

  private func accept(_ id: String) {
    runner.run(failure: adminText("settingsConnections.mailboxTransfer.failed")) {
      let capabilities = ClientsConnections.selfGrantable("google").map(\.id)
      if try await adminAuthorizeConsent(
        session, browser: browser, provider: "google", capabilities: capabilities, transferID: id) {
        onDone()
      }
    }
  }

  private func decline(_ id: String) {
    runner.run(failure: adminText("settingsConnections.mailboxTransfer.failed")) {
      _ = try await session.post("/api/v1/comms/google/transfers/" + adminSegment(id) + "/cancel")
    }
  }
}

/// A password mailbox's "transfer" button and its sheet.
struct AdminAccountMailTransfer: View {
  let session: AdminSession
  let connectionID: String
  let address: String
  let gmail: Bool
  let onTransferred: () -> Void
  @State var open = false

  var body: some View {
    NessieButtonRow {
      NessieButton(adminText("settingsConnections.mailboxTransfer.open")) { open = true }
    }
    .nessiePageMargin()
    .nessieSheet(
      adminText("settingsConnections.mailboxTransfer.title", ["address": address]),
      isPresented: $open, size: .large
    ) {
      AdminMailTransferForm(session: session, connectionID: connectionID, gmail: gmail) {
        open = false
        onTransferred()
      }
    }
  }
}

/// Who in the team takes over a private mailbox.
struct AdminMailTransferForm: View {
  let session: AdminSession
  let connectionID: String
  let gmail: Bool
  let onTransferred: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var person: String?
  @State var choosing = false

  private var base: String {
    (gmail ? "/api/v1/comms/google/" : "/api/v1/comms/mailbox-connections/") + adminSegment(connectionID)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settingsConnections.mailboxTransfer.description"))
      AdminPersonalLoad(
        key: "recipients-\(runner.version)",
        failure: adminText("settingsConnections.mailboxTransfer.rosterError"),
        load: { try await session.get(base + "/transfer-recipients") }
      ) { data in
        recipients(data["users"].items)
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func label(_ user: ChatValue) -> String {
    [user["displayName"].text, user["email"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func name(_ user: ChatValue) -> String {
    let display = user["displayName"].text
    return display.isEmpty ? user["email"].text : display
  }

  @ViewBuilder private func recipients(_ users: [ChatValue]) -> some View {
    let title = adminText("settingsConnections.mailboxTransfer.to")
    let selected = users.first { $0.id == person }
    if users.isEmpty {
      NessieEmptyState(adminText("settingsConnections.mailboxTransfer.empty"))
    } else {
      NessieSection {
        NessieListRow(
          title,
          subtitle: selected.map(label) ?? adminText("settingsConnections.mailboxTransfer.search"),
          accessory: .chevron
        ) { choosing = true }
      }
      .nessieSelectSheet(
        title, isPresented: $choosing, options: users.map { NessieOption($0.id, label($0)) },
        selection: $person, emptyTitle: adminText("settingsConnections.mailboxTransfer.empty"))
    }
    if let selected {
      confirmation(selected)
    }
  }

  @ViewBuilder private func confirmation(_ user: ChatValue) -> some View {
    let values = ["name": name(user)]
    NessieNotice(
      gmail
        ? adminText("settingsConnections.mailboxTransfer.googleConsequence", values)
        : adminText("settingsConnections.mailboxTransfer.consequence", values),
      tone: .warning
    )
    .nessiePageMargin()
    NessieButtonRow {
      NessieButton(title, variant: .primary, isLoading: runner.isBusy) { transfer(user.id) }
    }
    .nessiePageMargin()
  }

  private var title: String {
    if runner.isBusy { return adminText("settingsConnections.mailboxTransfer.transferring") }
    return gmail
      ? adminText("settingsConnections.mailboxTransfer.request")
      : adminText("settingsConnections.mailboxTransfer.transfer")
  }

  private func transfer(_ recipient: String) {
    runner.run(failure: adminText("settingsConnections.mailboxTransfer.failed"), reload: false) {
      _ = try await session.post(base + "/transfer", ["recipientUserId": recipient])
      onTransferred()
    }
  }
}

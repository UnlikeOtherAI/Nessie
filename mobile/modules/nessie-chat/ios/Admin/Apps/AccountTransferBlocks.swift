import NessieUI
import SwiftUI

/// Google ownership offers on one account: answer them, or offer the mailbox to somebody.
struct AccountGoogleTransfers: View {
  let session: AdminSession
  let sourceID: String
  let address: String
  @StateObject private var write = AppsWrite()

  var body: some View {
    AppsRead(
      session, key: "transfers-\(sourceID)",
      fallback: adminText("settingsConnections.mailboxTransfer.failed")
    ) {
      try await session.get("/api/v1/comms/google/transfers")
    } content: { data, reload in
      content(data["transfers"].items.filter { $0["sourceId"].text == sourceID }, reload)
    }
  }

  @ViewBuilder private func content(_ rows: [ChatValue], _ reload: @escaping () -> Void) -> some View {
    if rows.isEmpty {
      AccountTransferForm(
        session: session, sourceID: sourceID, gmail: true, address: address, onTransferred: reload)
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        ForEach(rows, id: \.id) { row in
          let incoming = row["incoming"].yes
          let values = ["address": row["address"].text]
          NessieNotice(
            incoming
              ? adminText("settingsConnections.mailboxTransfer.incoming", values)
              : adminText("settingsConnections.mailboxTransfer.waiting", values)
          )
          .nessiePageMargin()
          if incoming {
            AppsAction(
              title: adminText("settingsConnections.mailboxTransfer.accept"), variant: .primary,
              disabled: write.busy
            ) {
              accept(row.id)
            }
          }
          AppsAction(
            title: incoming
              ? adminText("settingsConnections.mailboxTransfer.decline")
              : adminText("settingsConnections.mailboxTransfer.cancelRequest"),
            disabled: write.busy
          ) {
            decline(row.id, reload)
          }
        }
        AppsFailure(message: write.failure)
      }
    }
  }

  private func accept(_ id: String) {
    write.run(session, fallback: adminText("settingsConnections.mailboxTransfer.failed")) {
      let answer = try await session.post(
        "/api/v1/comms/connections/google/start", ["mailboxTransferId": id])
      session.openExternal(answer["authorizeUrl"].text)
    }
  }

  private func decline(_ id: String, _ reload: @escaping () -> Void) {
    write.run(session, fallback: adminText("settingsConnections.mailboxTransfer.failed")) {
      try await session.post("/api/v1/comms/google/transfers/\(adminSegment(id))/cancel")
      reload()
    }
  }
}

/// Choosing a team member to own a private mailbox, with what follows said before it happens.
struct AccountTransferForm: View {
  let session: AdminSession
  let sourceID: String
  let gmail: Bool
  let address: String
  let onTransferred: () -> Void

  @State private var open = false
  @State private var person = ""
  @State private var search = ""
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var base: String {
    let root = gmail ? "/api/v1/comms/google" : "/api/v1/comms/mailbox-connections"
    return "\(root)/\(adminSegment(sourceID))"
  }

  var body: some View {
    AppsAction(title: adminText("settingsConnections.mailboxTransfer.open")) { open = true }
      .nessieSheet(
        adminText("settingsConnections.mailboxTransfer.title", ["address": address]), isPresented: $open,
        size: .large
      ) {
        if open { sheet }
      }
  }

  private var sheet: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsProse(text: adminText("settingsConnections.mailboxTransfer.description"))
      AppsRead(
        session, key: "recipients-\(sourceID)-\(turn)",
        fallback: adminText("settingsConnections.mailboxTransfer.rosterError")
      ) {
        try await session.get("\(base)/transfer-recipients")
      } content: { data, _ in
        recipients(data["users"].items)
      }
      AppsAction(title: adminText("settingsConnections.mailboxTransfer.cancel"), disabled: write.busy) {
        close()
      }
    }
  }

  private func name(_ user: ChatValue) -> String? {
    user["displayName"].appsText ?? user["email"].appsText
  }

  @ViewBuilder private func recipients(_ users: [ChatValue]) -> some View {
    let needle = search.trimmingCharacters(in: .whitespaces)
    let options = users.filter { user in
      needle.isEmpty
        || [user["displayName"].text, user["email"].text].contains {
          $0.localizedCaseInsensitiveContains(needle)
        }
    }
    let selected = users.first { $0.id == person }
    if users.isEmpty {
      NessieEmptyState(adminText("settingsConnections.mailboxTransfer.empty"), icon: .users)
    } else {
      NessieSearchField(text: $search, placeholder: adminText("settingsConnections.mailboxTransfer.search"))
        .nessiePageMargin()
      if options.isEmpty {
        AppsProse(text: adminText("settingsConnections.mailboxTransfer.empty"))
      } else {
        NessieSection(adminText("settingsConnections.mailboxTransfer.to")) {
          ForEach(options, id: \.id) { user in
            NessieChoiceRow(
              AppsText.join([user["displayName"].appsText, user["email"].appsText]), kind: .single,
              isSelected: person == user.id
            ) { person = user.id }
          }
        }
      }
      if let selected {
        confirm(selected)
      }
    }
  }

  @ViewBuilder private func confirm(_ user: ChatValue) -> some View {
    if let name = name(user) {
      NessieNotice(
        gmail
          ? adminText("settingsConnections.mailboxTransfer.googleConsequence", ["name": name])
          : adminText("settingsConnections.mailboxTransfer.consequence", ["name": name]),
        tone: .warning
      )
      .nessiePageMargin()
      AppsFailure(message: write.failure)
      AppsAction(
        title: write.busy
          ? adminText("settingsConnections.mailboxTransfer.transferring")
          : gmail
            ? adminText("settingsConnections.mailboxTransfer.request")
            : adminText("settingsConnections.mailboxTransfer.transfer"),
        variant: .primary, disabled: write.busy
      ) {
        transfer(user.id)
      }
    } else {
      NessieNotice(
        adminText("settingsConnections.mailboxTransfer.recipientUnavailable"), tone: .danger
      )
      .nessiePageMargin()
    }
  }

  private func close() {
    guard !write.busy else { return }
    open = false
    person = ""
    search = ""
    write.failure = nil
  }

  private func transfer(_ recipient: String) {
    write.run(session, fallback: adminText("settingsConnections.mailboxTransfer.failed")) {
      do {
        try await session.post("\(base)/transfer", ["recipientUserId": recipient])
      } catch {
        turn += 1
        throw error
      }
      open = false
      person = ""
      search = ""
      onTransferred()
    }
  }
}

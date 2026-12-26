import NessieUI
import SwiftUI

/// Another mailbox, the person's own: the web's mailbox form (`MailboxConnectionForm`), which the work
/// app's accounts draw too. The server finds the mail servers from the address and password; when it
/// cannot, the form asks for one server, then the one leg still missing, then every setting by hand.
struct FamilySetupMailbox: View {
  let api: ChatAPI

  @State private var addresses: [String] = []
  @State private var adding = false
  @State private var revision = 0

  var body: some View {
    NessieListRow(
      familyText("setup.email.other.name"),
      subtitle: addresses.isEmpty ? familyText("setup.email.other.detail") : addresses.joined(separator: ", "),
      leading: .icon(.mail, tone: .neutral), subtitleLines: 4)
    NessieButton(familyText(addresses.isEmpty ? "setup.email.connect" : "setup.email.other.another")) { adding = true }
      .accessibilityLabel(familyText("setup.email.connectNamed", ["name": familyText("setup.email.other.name")]))
      .accessibilityIdentifier("family.setup.mailbox")
      .familyCardBlock()
      .task(id: revision) { await load() }
      .nessieSheet(familyText("setup.email.other.name"), isPresented: $adding, size: .large) {
        MailboxConnectForm(api: api) { _ in
          adding = false
          revision += 1
        }
        .padding(NessieSpace.s16)
      }
  }

  /// The mailboxes this person connected themselves. When they cannot be read, the row still offers to add one.
  @MainActor private func load() async {
    guard let read = try? await api.get("/api/v1/comms/mailbox-connections", forceNetwork: true),
      !Task.isCancelled, api.isActive
    else { return }
    addresses = (read["connections"] == .null ? read.items : read["connections"].items)
      .filter { $0["scope"].text == "user" && $0["ownerUserId"].text == api.userID }
      .map { $0["address"].text }
  }
}

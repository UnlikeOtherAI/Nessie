import NessieUI
import SwiftUI

/// An empty chat with a helper: who it is, what it does, and three things to ask. A press sends
/// the line as the person's own message, so a child who does not know what to write gets going.
struct FamilyChatStarters: View {
  let api: ChatAPI
  let open: FamilyOpenChat
  let key: String

  /// One identifier per line, so a second press after a lost answer sends nothing twice.
  @State private var identifiers: [String: String] = [:]
  @State private var sending = false
  @State private var refused = false

  private var name: String { FamilyChats.name(open.chat) }

  var body: some View {
    VStack(spacing: NessieSpace.s12) {
      NessieAvatar(
        name: name, image: FamilyArt.helper(key), icon: key == "nessie" ? .sparkles : .bot, size: .xxl, shape: .tile)
      Text(name).font(.headline)
      Text(key == "nessie" ? familyText("chat.nessieRole") : familyHomeText("helpers.helper." + key + ".about"))
        .font(.subheadline).multilineTextAlignment(.center)
      Text(familyText("chat.starters.title")).font(.footnote.weight(.semibold))
      ForEach(["one", "two", "three"], id: \.self) { slot in
        let line = familyText("chat.starters." + key + "." + slot)
        NessieButton(line, variant: .secondary, fullWidth: true) { send(line) }
          .disabled(sending)
      }
      if refused { FamilyRefusalLine(text: familyText("chat.manage.failed")) }
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s16)
    .frame(maxWidth: .infinity)
  }

  private func send(_ line: String) {
    let identifier = identifiers[line] ?? UUID().uuidString.lowercased()
    identifiers[line] = identifier
    sending = true
    refused = false
    Task { @MainActor in
      defer { sending = false }
      do {
        try await api.get(
          "/api/v1/messaging/threads/" + open.thread + "/messages", "POST",
          ["content": line, "clientMessageId": identifier])
      } catch {
        refused = !Task.isCancelled && api.isActive
      }
    }
  }
}

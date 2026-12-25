import NessieUI
import SwiftUI

/// Who reacted to a message, one row for each emoji.
struct ChatReactorsSheet: View {
  struct Entry: Identifiable {
    let emoji: String
    let names: [String]
    var id: String { emoji }
  }

  @EnvironmentObject private var palette: ChatPalette
  let entries: [Entry]

  var body: some View {
    NavigationStack {
      List(entries) { entry in
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Text(entry.emoji)
          Text(ListFormatter.localizedString(byJoining: entry.names)).foregroundStyle(palette.text)
        }.accessibilityElement(children: .combine).listRowBackground(palette.surface)
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .navigationTitle(L("Who reacted")).navigationBarTitleDisplayMode(.inline)
    }
  }
}

extension ChatConversation {
  /// A reactor's name as this conversation already knows it: the reader, a member, an agent or an author.
  private func reactorName(_ reaction: ChatValue) -> String {
    let user = reaction["userId"].text
    if !user.isEmpty, user == api.userID { return L("You") }
    let agentID = reaction["agentId"].text
    if let agent = agents.first(where: { $0.id == agentID }) { return agent.label }
    let id = user.isEmpty ? agentID : user
    let known = mentions.identities[id]?.label ?? ""
    if !known.isEmpty { return known }
    let author = store.rows.first { !user.isEmpty && $0["userId"].text == user }?["author"].label ?? ""
    return author.isEmpty ? L("Someone") : author
  }

  func reactors(of messageID: String) -> [ChatReactorsSheet.Entry] {
    let reactions = store.rows.first { $0.id == messageID }?["reactions"].items ?? []
    let byEmoji = Dictionary(grouping: reactions) { $0["emoji"].text }
    var seen = Set<String>()
    return reactions.map { $0["emoji"].text }.filter { !$0.isEmpty && seen.insert($0).inserted }.map { emoji in
      ChatReactorsSheet.Entry(emoji: emoji, names: (byEmoji[emoji] ?? []).map(reactorName))
    }
  }
}

import NessieUI
import SwiftUI

/// An earlier message as the conversation a link sits in has it: who wrote it and how it starts.
/// The excerpt is empty where the reader may not read it.
struct ChatEarlierMessage {
  let author: String
  let excerpt: String
  static let length = 140
}

private struct ChatEarlierMessageKey: EnvironmentKey {
  static let defaultValue: (String) -> ChatEarlierMessage? = { _ in nil }
}

extension EnvironmentValues {
  var chatEarlierMessage: (String) -> ChatEarlierMessage? {
    get { self[ChatEarlierMessageKey.self] }
    set { self[ChatEarlierMessageKey.self] = newValue }
  }
}

extension ChatConversation {
  /// Answers from the loaded messages, never a copy kept on the reply.
  func earlierMessage(_ id: String) -> ChatEarlierMessage? {
    guard let message = displayRows.first(where: { $0.id == id }), message["deletedAt"] == .null else { return nil }
    let flat = message["restricted"].yes ? ""
      : chatMessageText(message).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    let author: String
    if message["role"].text == "assistant", !message["agentId"].text.isEmpty {
      let agent = message["agentId"].text
      let record = agents.first { $0.id == agent } ?? mentions.identities[agent] ?? .null
      author = record.label.isEmpty ? L("Assistant") : record.label
    } else if message["userId"].text == api.userID {
      author = L("You")
    } else {
      author = message["author"].label.isEmpty ? L("Someone") : message["author"].label
    }
    let long = flat.count > ChatEarlierMessage.length
    return ChatEarlierMessage(
      author: author, excerpt: long ? String(flat.prefix(ChatEarlierMessage.length)) + "…" : flat)
  }
}

/// The link from a reply back to the earlier message it is about.
struct MessageReferenceCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatEarlierMessage) private var earlierMessage
  let card: ChatCardContext

  var body: some View {
    let id = card.metadata["messageRef"]["messageId"].text
    let earlier = earlierMessage(id)
    let thread = card.message["threadId"].text
    Button {
      card.navigate(card.threadPath + "/replies/" + id)
    } label: {
      HStack(alignment: .top, spacing: NessieSpace.s8) {
        Image(systemName: "arrowshape.turn.up.left").foregroundStyle(palette.textMuted).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(earlier?.author ?? L("Earlier message")).fontWeight(.semibold).foregroundStyle(palette.text)
          if let excerpt = earlier?.excerpt, !excerpt.isEmpty {
            Text(excerpt).lineLimit(1).foregroundStyle(palette.textMuted)
          }
        }
      }
      .font(.caption).padding(.horizontal, 10).padding(.vertical, 6)
      .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
    }
    .buttonStyle(.plain).disabled(UUID(uuidString: thread) == nil)
    .accessibilityLabel(earlier.map { String(format: L("messageRef.goToEarlierMessageFrom"), $0.author) }
      ?? L("messageRef.goToEarlierMessage"))
  }
}

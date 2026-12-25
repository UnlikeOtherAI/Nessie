import Foundation

/// One agent's part of a conversation, as its panel shows it: what it said and what people asked of it.
struct ChatAgentFeed: Equatable {
  let id: String
  let name: String

  func shows(_ message: ChatValue) -> Bool {
    if message["agentId"].text == id { return true }
    guard message["role"].text == "user" else { return false }
    return message["metadata"]["mentions"]["agentIds"].items.contains { $0.text == id }
      || writesName(message["content"].text)
  }

  /// The `@name` the composer writes, ending where a name ends.
  private func writesName(_ text: String) -> Bool {
    var search = text.startIndex..<text.endIndex
    while let found = text.range(of: "@" + name, options: .caseInsensitive, range: search) {
      if found.upperBound == text.endIndex { return true }
      let next = text[found.upperBound]
      if next.isWhitespace || ".,!?;:()[]{}".contains(next) { return true }
      search = found.upperBound..<text.endIndex
    }
    return false
  }
}

extension ChatConversation {
  /// The room's assistant presence that wrote a message: somebody's assistant standing in the room for them.
  func assistantPresence(_ message: ChatValue) -> ChatValue? {
    let principal = message["onBehalfOfUserId"].text
    guard message["role"].text == "assistant", !principal.isEmpty else { return nil }
    return channel["personalAssistantPresences"].items.first {
      $0["agentId"].text == message["agentId"].text && $0["principalUserId"].text == principal
    }
  }
}

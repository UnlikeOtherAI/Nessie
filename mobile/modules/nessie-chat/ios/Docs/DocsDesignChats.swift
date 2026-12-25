import Foundation

extension DocsDesignContext {
  /// The conversation is private; the edits are not.
  var privacy: String { docsText(isWireframe ? "wireframe.privacy" : "wireframe.filePrivacy") }
}

/// The private conversations with the designer that were opened from their documents. The same conversation opened
/// from the channel list is an ordinary one, as on the web.
@MainActor enum DocsDesignChats {
  private static var contexts: [String: DocsDesignContext] = [:]

  static func context(thread: String) -> DocsDesignContext? { contexts[thread] }

  /// Finds or makes this person's conversation about the document, and returns its address.
  static func open(_ api: ChatAPI, page: DocsPage, path: String? = nil) async throws -> String {
    let found = try await api.get(
      "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/design-conversation", "POST", [:])
    let (channel, thread) = (found["channelId"].text, found["threadId"].text)
    guard !channel.isEmpty, !thread.isEmpty else { throw ChatFailure(message: docsText("wireframe.chatError")) }
    contexts[thread] = DocsDesignContext(pageId: page.id, path: path, isWireframe: page.kind == "package")
    return "/channels/" + ClientsLink.segment(channel) + "/threads/" + ClientsLink.segment(thread)
  }
}

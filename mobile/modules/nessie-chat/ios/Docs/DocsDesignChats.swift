import Foundation

extension DocsDesignContext {
  /// The conversation is private; the edits are not.
  var privacy: String { docsText(isWireframe ? "wireframe.privacy" : "wireframe.filePrivacy") }
}

/// The private conversations with the designer that were opened from their documents. The same conversation opened
/// from the channel list is an ordinary one, as on the web.
@MainActor enum DocsDesignChats {
  private static var contexts: [String: DocsDesignContext] = [:]
  /// When the designer was asked for a page that had just been made, and its revision then, by the page's id.
  private static var asked: [String: (at: Date, revision: Int)] = [:]
  /// Pages that were asked for without some of the photos chosen for them.
  private static var short: Set<String> = []

  static func context(thread: String) -> DocsDesignContext? { contexts[thread] }

  /// Whether the designer was asked for the page a moment ago and nothing has been written into it since.
  static func awaits(_ page: DocsPage) -> Bool {
    asked[page.id].map { $0.revision == page.revision && Date().timeIntervalSince($0.at) < 180 } ?? false
  }

  static func missedPhotos(page id: String) -> Bool { short.contains(id) }

  static func began(page id: String) { asked[id] = nil }

  /// Finds or makes this person's conversation about the document, and returns its address.
  static func open(_ api: ChatAPI, page: DocsPage, path: String? = nil) async throws -> String {
    let (channel, thread) = try await conversation(api, page: page)
    contexts[thread] = DocsDesignContext(pageId: page.id, path: path, isWireframe: page.kind == "package")
    return "/channels/" + ClientsLink.segment(channel) + "/threads/" + ClientsLink.segment(thread)
  }

  /// Says the first thing in it. `pictures` are files beside the page, by name.
  static func ask(
    _ api: ChatAPI, page: DocsPage, words: String, pictures: [String], missedPhotos: Bool = false
  ) async throws {
    let (_, thread) = try await conversation(api, page: page)
    var about = DocsDesignContext(pageId: page.id, isWireframe: page.kind == "package").body
    if !pictures.isEmpty { about["pictures"] = pictures }
    _ = try await api.get(
      "/api/v1/messaging/threads/" + ClientsLink.segment(thread) + "/messages", "POST",
      ["clientMessageId": UUID().uuidString.lowercased(), "content": words, "wireframeContext": about])
    asked[page.id] = (Date(), page.revision)
    if missedPhotos { short.insert(page.id) }
  }

  private static func conversation(_ api: ChatAPI, page: DocsPage) async throws -> (channel: String, thread: String) {
    let found = try await api.get(
      "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/design-conversation", "POST", [:])
    let (channel, thread) = (found["channelId"].text, found["threadId"].text)
    guard !channel.isEmpty, !thread.isEmpty else { throw ChatFailure(message: docsText("wireframe.chatError")) }
    return (channel, thread)
  }
}

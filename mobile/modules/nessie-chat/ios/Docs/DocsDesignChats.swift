import Foundation

extension DocsDesignContext {
  /// The conversation is private; the edits are not.
  var privacy: String { docsText(isWireframe ? "wireframe.privacy" : "wireframe.filePrivacy") }
}

/// The private conversations with the designer that were opened from their documents. The same conversation opened
/// from the channel list is an ordinary one, as on the web.
@MainActor enum DocsDesignChats {
  private static var contexts: [String: DocsDesignContext] = [:]
  /// The revision of a page that had just been made when the designer was asked for it, by the page's id.
  private static var asked: [String: Int] = [:]
  /// Pages that were asked for without some of the photos chosen for them.
  private static var short: Set<String> = []
  private static var turns: [String: DocsDesignTurn] = [:]

  static func context(thread: String) -> DocsDesignContext? { contexts[thread] }

  /// What was last asked for on the page, kept while the app runs: the person may leave the page and come back.
  static func turn(page id: String) -> DocsDesignTurn {
    if let known = turns[id] { return known }
    let turn = DocsDesignTurn()
    turns[id] = turn
    return turn
  }

  /// Whether the designer was asked for a new page, is still at it, and has written nothing into it yet.
  static func awaits(_ page: DocsPage) -> Bool {
    asked[page.id] == page.revision && turn(page: page.id).question != nil
  }

  static func missedPhotos(page id: String) -> Bool { short.contains(id) }

  static func began(page id: String) { asked[id] = nil }

  /// Finds or makes this person's conversation about the document, and returns its address.
  static func open(_ api: ChatAPI, page: DocsPage, path: String? = nil) async throws -> String {
    let (channel, thread) = try await conversation(api, page: page)
    contexts[thread] = DocsDesignContext(pageId: page.id, path: path, isWireframe: page.kind == "package")
    return "/channels/" + ClientsLink.segment(channel) + "/threads/" + ClientsLink.segment(thread)
  }

  /// Says something in it. `path` is the page of the wireframe on screen, `pictures` are files beside the page, by
  /// name, and `isNew` says that nothing has been drawn on it yet.
  static func ask(
    _ api: ChatAPI, page: DocsPage, words: String, path: String? = nil, pictures: [String] = [],
    missedPhotos: Bool = false, isNew: Bool = false
  ) async throws {
    let (_, thread) = try await conversation(api, page: page)
    var about = DocsDesignContext(pageId: page.id, path: path, isWireframe: page.kind == "package").body
    if !pictures.isEmpty { about["pictures"] = pictures }
    let sent = try await api.get(
      "/api/v1/messaging/threads/" + ClientsLink.segment(thread) + "/messages", "POST",
      ["clientMessageId": UUID().uuidString.lowercased(), "content": words, "wireframeContext": about])
    if isNew { asked[page.id] = page.revision }
    if missedPhotos { short.insert(page.id) }
    turn(page: page.id).began(thread: thread, sentAt: sent["message"]["createdAt"].text)
  }

  private static func conversation(_ api: ChatAPI, page: DocsPage) async throws -> (channel: String, thread: String) {
    let found = try await api.get(
      "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/design-conversation", "POST", [:])
    let (channel, thread) = (found["channelId"].text, found["threadId"].text)
    guard !channel.isEmpty, !thread.isEmpty else { throw ChatFailure(message: docsText("wireframe.chatError")) }
    return (channel, thread)
  }
}

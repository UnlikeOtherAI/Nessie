import Foundation

/// Each visit to All or Unread owns its page requests and read receipts.
struct ThreadInboxList {
  enum Mode { case reload, more, live }
  struct Request {
    let id = UUID()
    let mode: Mode
    let path: String
  }
  struct Mark {
    let visit: UUID
    let revision: UUID
    let item: ChatValue?
  }

  let unreadOnly: Bool
  private let visit = UUID()
  private var revision = UUID()
  private var current: Request?
  private var paged = false
  private(set) var loaded = false
  private(set) var items: [ChatValue] = []
  private(set) var unreadTotal = 0
  private(set) var cursor: String?

  init(unreadOnly: Bool) {
    self.unreadOnly = unreadOnly
  }

  var loading: Bool { current != nil && !loaded }
  var loadingMore: Bool { current?.mode == .more }

  mutating func start(_ mode: Mode) -> Request? {
    if mode == .live && current != nil { return nil }
    var components = URLComponents()
    components.path = "/api/v1/messaging/channels/inbox/threads"
    var query: [URLQueryItem] = []
    if unreadOnly { query.append(URLQueryItem(name: "unread", value: "true")) }
    if mode == .more {
      guard let cursor, current == nil || current?.mode == .live else { return nil }
      query.append(URLQueryItem(name: "cursor", value: cursor))
    }
    if !query.isEmpty { components.queryItems = query }
    guard let path = components.string else { return nil }
    let request = Request(mode: mode, path: path)
    current = request
    return request
  }

  func isCurrent(_ request: Request) -> Bool { current?.id == request.id }

  mutating func finish(_ request: Request) {
    if isCurrent(request) { current = nil }
  }

  mutating func receive(_ request: Request, data: ChatValue) {
    guard isCurrent(request) else { return }
    let first = data["items"].items
    let next = data["nextCursor"].text
    let hasMore = data["hasMore"].yes && !next.isEmpty
    let combined: [ChatValue]
    if request.mode == .live, paged, hasMore,
      let older = InboxPageOrder.latestReply.olderRows(after: first, in: items) {
      combined = first + older
    } else {
      combined = request.mode == .more ? items + first : first
      cursor = hasMore ? next : nil
      paged = request.mode == .more
    }
    var seen = Set<String>()
    items = combined.filter { seen.insert($0["rootMessageId"].text).inserted }
    unreadTotal = data["unreadTotal"].count
    loaded = true
    revision = UUID()
  }

  func mark(_ item: ChatValue? = nil) -> Mark {
    Mark(visit: visit, revision: revision, item: item)
  }

  func owns(_ mark: Mark) -> Bool { mark.visit == visit }

  /// A refusal needs no rollback. Apply only the confirmed reply, never a newer one.
  mutating func confirm(_ mark: Mark) {
    guard owns(mark) else { return }
    current = nil
    if let item = mark.item {
      guard let index = items.firstIndex(where: {
        $0["rootMessageId"] == item["rootMessageId"] && $0["latestReply"].id == item["latestReply"].id
      }), items[index]["unread"].yes else { return }
      if unreadOnly { items.remove(at: index) } else { items[index] = Self.read(items[index]) }
      unreadTotal = max(0, unreadTotal - 1)
    } else {
      // A refresh during the bulk write may have found replies outside its scope.
      guard revision == mark.revision else { return }
      items = unreadOnly ? [] : items.map(Self.read)
      unreadTotal = 0
    }
    if unreadOnly && unreadTotal == 0 {
      paged = false
      cursor = nil
    }
    revision = UUID()
  }

  private static func read(_ item: ChatValue) -> ChatValue {
    guard case .object(var fields) = item else { return item }
    fields["unread"] = .flag(false)
    return .object(fields)
  }
}

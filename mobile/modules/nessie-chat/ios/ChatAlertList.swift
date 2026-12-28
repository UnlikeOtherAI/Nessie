import Foundation

/// A live read refreshes the first page. A complete first page replaces even a previously paged list.
struct ChatAlertList {
  enum Mode { case reload, more, live }
  struct Request {
    let id = UUID()
    let mode: Mode
    let path: String
    let markVersion: Int
  }
  struct ReadMark {
    let alertID: String
    let token = UUID()
  }

  let unreadOnly: Bool
  private(set) var rows: [ChatValue] = []
  private(set) var nextCursor: String?
  private(set) var loaded = false
  private(set) var failedRead: Mode?
  private(set) var failedMarks = Set<String>()
  private var marking: [String: UUID] = [:]
  private var confirmed = Set<String>()
  private var markVersion = 0
  private var current: Request?
  private var refreshPending = false
  private var paged = false
  private(set) var unreadCount = 0
  var markAllFailed = false

  init(unreadOnly: Bool) {
    self.unreadOnly = unreadOnly
  }

  var canMarkAll: Bool { unreadCount > 0 || rows.contains(where: isUnread) }
  var loading: Bool { current != nil }

  func isUnread(_ alert: ChatValue) -> Bool {
    alert["readAt"] == .null && !confirmed.contains(alert.id)
  }

  mutating func startMark(_ alert: ChatValue) -> ReadMark? {
    guard isUnread(alert), marking[alert.id] == nil else { return nil }
    let request = ReadMark(alertID: alert.id)
    marking[alert.id] = request.token
    failedMarks.remove(alert.id)
    return request
  }

  mutating func finishMark(_ request: ReadMark, remaining: Int?) {
    let id = request.alertID
    guard marking[id] == request.token else { return }
    marking[id] = nil
    guard let remaining else {
      if rows.contains(where: { $0.id == id && isUnread($0) }) { failedMarks.insert(id) }
      return
    }
    markVersion += 1
    unreadCount = remaining
    confirmed.insert(id)
    if unreadOnly { rows.removeAll { $0.id == id } }
    if !canMarkAll { markAllFailed = false }
  }

  mutating func markedAll(unreadCount: Int) {
    markVersion += 1
    self.unreadCount = unreadCount
    markAllFailed = false
    if unreadCount == 0 {
      marking.removeAll()
      failedMarks.removeAll()
      confirmed.formUnion(rows.map(\.id))
    }
    // A confirmed empty unread list stays empty even if its follow-up GET fails.
    if unreadOnly && unreadCount == 0 {
      rows = []
      nextCursor = nil
      paged = false
      failedRead = nil
    }
  }

  mutating func start(_ mode: Mode) -> Request? {
    if mode == .live, current != nil {
      refreshPending = true
      return nil
    }
    var path = "/api/v1/messaging/alerts?includeTotal=true&limit=25"
    if unreadOnly { path += "&unread=true" }
    if mode == .more {
      guard let nextCursor, current == nil else { return nil }
      path += "&cursor=" + nextCursor
    }
    if mode != .live { failedRead = nil }
    let request = Request(mode: mode, path: path, markVersion: markVersion)
    current = request
    return request
  }

  mutating func receive(_ request: Request, page: ChatValue, summary: ChatValue?) {
    guard current?.id == request.id else { return }
    let first = page["data"].items
    if request.mode == .live, paged {
      // The new first page replaces the whole prefix, including alerts
      // read elsewhere. Only an overlapping boundary proves continuity.
      if let boundary = first.last, let index = rows.firstIndex(where: { $0.id == boundary.id }),
        index + 1 < rows.count {
        rows.removeFirst(index + 1)
      } else {
        paged = false
        if failedRead == .more { failedRead = nil }
      }
    }
    let meta = page["meta"]
    let next = meta["nextCursor"].text
    let hasMore = meta["hasMore"].yes && !next.isEmpty
    let keepLater = request.mode == .live && paged && hasMore
    let ordered = keepLater ? first + rows : (request.mode == .more ? rows : []) + first
    var seen = Set<String>()
    // A GET begun before the write may still contain the old unread row.
    confirmed.formIntersection(ordered.filter { $0["readAt"] == .null }.map(\.id))
    rows = ordered.filter { seen.insert($0.id).inserted && (!unreadOnly || isUnread($0)) }
    failedMarks.formIntersection(rows.filter(isUnread).map(\.id))
    if !keepLater {
      nextCursor = hasMore ? next : nil
      paged = request.mode == .more
    }
    if request.markVersion == markVersion { unreadCount = summary?["unreadCount"].count ?? 0 }
    if !canMarkAll { markAllFailed = false }
    if request.mode != .live || failedRead != .more || nextCursor == nil { failedRead = nil }
    loaded = true
  }

  mutating func fail(_ request: Request) {
    guard current?.id == request.id, request.mode != .live else { return }
    failedRead = request.mode
  }

  /// Coalesce events during a pending page without letting them interrupt an explicit retry.
  mutating func finish(_ request: Request) -> Bool {
    guard current?.id == request.id else { return false }
    current = nil
    defer { refreshPending = false }
    return refreshPending
  }
}

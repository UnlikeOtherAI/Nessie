import Combine
import Foundation

/// An agent's exchanges with other agents, which are conversations too. They are read on their own cursor and drawn
/// among the chats by when each last spoke, so a failure here never hides the chats.
@MainActor
final class AgentExchangeList: ObservableObject {
  @Published private(set) var query: AgentConversationList.Query?
  @Published private(set) var rows: [ChatValue] = []
  @Published private(set) var hasMore = false
  @Published private(set) var loading = false
  @Published private(set) var failed = false
  private var depth = 1
  private var request: UUID?
  var empty: Bool { query != nil && rows.isEmpty && !hasMore && !failed && !loading }

  func load(
    _ scope: AgentConversationList.Query, deeper: Bool = false, read: AgentConversationList.Read
  ) async {
    guard !Task.isCancelled else { return }
    if query != scope {
      guard !deeper else { return }
      if query?.matches(scope) != true {
        rows = []
        depth = 1
        hasMore = false
      }
      query = scope
    } else if request != nil {
      return
    }
    // A different search can start while this one is still awaiting its last page.
    let current = UUID()
    request = current
    // A background refresh of visible exchanges keeps the list in place.
    loading = rows.isEmpty || deeper || failed
    failed = false
    defer {
      if request == current {
        request = nil
        loading = false
      }
    }
    // Keep the requested depth on failure so Retry reaches the same page.
    if deeper { depth += 1 }
    do {
      var next = ""
      var items: [ChatValue] = []
      var more = false
      for index in 0..<depth {
        var target = URLComponents()
        target.path = "/api/v1/agents/" + scope.agent + "/communications"
        target.queryItems = [URLQueryItem(name: "limit", value: "30")]
        if !scope.search.isEmpty { target.queryItems?.append(.init(name: "q", value: scope.search)) }
        if !next.isEmpty { target.queryItems?.append(.init(name: "cursor", value: next)) }
        // The server parses '+' in a form query as a space.
        let page = try await read(target.string?.replacingOccurrences(of: "+", with: "%2B") ?? "")
        guard request == current, !Task.isCancelled else { return }
        items += page["data"]["items"].items
        next = page["meta"]["nextCursor"].text
        more = page["meta"]["hasMore"].yes && !next.isEmpty
        if !more {
          depth = index + 1
          break
        }
      }
      var seen = Set<String>()
      rows = items.filter { !$0.id.isEmpty && seen.insert($0.id).inserted }
      hasMore = more
    } catch {
      guard request == current, !Task.isCancelled else { return }
      // Somebody who may not read the agent's exchanges has none here.
      if let status = (error as? ChatFailure)?.status, status == 403 || status == 404 {
        rows = []
        hasMore = false
        depth = 1
      } else {
        failed = true
      }
    }
  }
}

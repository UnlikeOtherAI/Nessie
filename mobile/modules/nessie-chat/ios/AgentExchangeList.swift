import NessieUI
import SwiftUI

/// An agent's exchanges with other agents, which are conversations too. They are read on their own cursor and drawn
/// among the chats by when each last spoke, so a failure here never hides the chats.
@MainActor final class AgentExchangeList: ObservableObject {
  @Published private(set) var rows: [ChatValue] = []
  @Published private(set) var hasMore = false
  @Published private(set) var loading = false
  @Published private(set) var failed = false
  private var inFlight = false
  private var depth = 0
  private var key = ""

  func load(api: ChatAPI, agent: String, search: String, deeper: Bool = false) async {
    if key != agent + "\n" + search {
      key = agent + "\n" + search
      rows = []
      depth = 0
      hasMore = false
    }
    guard !inFlight else { return }
    inFlight = true
    loading = depth == 0 || deeper
    failed = false
    defer {
      loading = false
      inFlight = false
    }
    let wanted = max(1, depth + (deeper ? 1 : 0))
    do {
      var next = ""
      var read: [ChatValue] = []
      var more = false
      for _ in 0..<wanted {
        var target = URLComponents()
        target.path = "/api/v1/agents/" + agent + "/communications"
        target.queryItems = [URLQueryItem(name: "limit", value: "30")]
        if !search.isEmpty { target.queryItems?.append(.init(name: "q", value: search)) }
        if !next.isEmpty { target.queryItems?.append(.init(name: "cursor", value: next)) }
        // The server parses '+' in a form query as a space.
        let page = try await api.page(target.string?.replacingOccurrences(of: "+", with: "%2B") ?? "")
        read += page["data"]["items"].items
        next = page["meta"]["nextCursor"].text
        more = page["meta"]["hasMore"].yes && !next.isEmpty
        if !more { break }
      }
      guard api.isActive, !Task.isCancelled, key == agent + "\n" + search else { return }
      var seen = Set<String>()
      rows = read.filter { !$0.id.isEmpty && seen.insert($0.id).inserted }
      hasMore = more
      depth = wanted
    } catch {
      if Task.isCancelled { return }
      // Somebody who may not read the agent's exchanges has none here.
      if let status = (error as? ChatFailure)?.status, status == 403 || status == 404 {
        rows = []
        hasMore = false
      } else {
        failed = true
      }
    }
  }
}

/// One exchange as a row of the conversation list: who it was with, what it was about and its last line.
struct AgentExchangeRow: View {
  let exchange: ChatValue
  let agent: String
  let navigate: (String) -> Void

  var body: some View {
    let others = exchange["participants"].items.filter { $0.id != agent }.map { $0["name"].text }
    let title = exchange["title"].text
    NessieConversationRow(
      others.isEmpty ? title : ListFormatter.localizedString(byJoining: others) + " · " + title,
      preview: exchange["lastMessagePreview"].text,
      time: ChatTranscript.relative(exchange["lastActivityAt"].text)
    ) { navigate("/admin/agents/" + agent + "/communications/" + exchange.id) }
  }
}

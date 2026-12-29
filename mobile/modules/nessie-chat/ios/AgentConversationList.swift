import Combine
import Foundation

enum ConversationListPart: Hashable {
  case ongoing, chats, ordinary
  /// Workspace threads, folded apart beside a room.
  case tickets, documents, events

  static let folds: [ConversationListPart] = [.tickets, .documents, .events]

  /// The server's `work` filter for a fold.
  var work: String? {
    switch self {
    case .tickets: "ticket"
    case .documents: "document"
    case .events: "event"
    case .ongoing, .chats, .ordinary: nil
    }
  }

  /// One history reaches all of the agent's rooms, so no room is named.
  func path(agent: String, search: String, cursor: String?) -> String {
    var target = URLComponents()
    target.path = "/api/v1/agents/" + agent + "/conversations"
    var query: [URLQueryItem] = []
    if self == .ongoing || self == .chats {
      query.append(.init(name: "bound", value: self == .ongoing ? "only" : "exclude"))
    }
    if let work { query.append(.init(name: "work", value: work)) }
    if self == .ongoing { query.append(.init(name: "limit", value: "15")) }
    if !search.isEmpty { query.append(.init(name: "q", value: search)) }
    if let cursor { query.append(.init(name: "cursor", value: cursor)) }
    target.queryItems = query
    // The server parses '+' in a form query as a space.
    return target.string?.replacingOccurrences(of: "+", with: "%2B") ?? ""
  }
}

struct ConversationPages {
  var rows: [ChatValue] = []
  var cursor: String?
  var depth = 0
  var loading = false
  var failed = false
  var retryAppend = false
  var settled: Bool { depth > 0 && !failed && !loading }

  mutating func append(_ page: ChatValue, part: ConversationListPart, agent: String) throws {
    guard case .array(let items) = page["data"] else { throw URLError(.cannotParseResponse) }
    let eligible = items.filter {
      !$0.id.isEmpty && $0["agentId"].text == agent
        && (part != .ongoing || !$0["source"]["kind"].text.isEmpty)
    }
    var seen = Set(rows.map(\.id))
    rows += eligible.filter { seen.insert($0.id).inserted }
    depth += 1
    let meta = page["meta"]
    let next = meta["nextCursor"].text
    // A server predating "bound" returns the same plain chats in both reads. Do not follow
    // its cursor when the whole Ongoing page had no sources.
    let unsupported = part == .ongoing && !items.isEmpty && eligible.isEmpty
    cursor = !unsupported && meta["hasMore"].yes && !next.isEmpty && next != cursor ? next : nil
  }

  func window(expanded: Bool, active: String?) -> [ChatValue] {
    guard !expanded else { return rows }
    let index = rows.firstIndex { $0.id == active } ?? -1
    return Array(rows.prefix(max(5, index + 1)))
  }

  func fetchOnExpand(expanded: Bool, shown: Int) -> Bool {
    cursor != nil && (expanded || rows.count <= shown)
  }
}

/// Every section has its own request and cursor trail. A live read starts at the beginning and
/// follows the NEW cursors to the loaded depth. Publish only complete trails so a failure never
/// strands later pages on a cursor from a different snapshot.
@MainActor
final class AgentConversationList: ObservableObject {
  struct Query: Equatable {
    let owner: ObjectIdentifier
    let generation: String
    let channel: String
    let agent: String
    let search: String
    let split: Bool

    func matches(_ other: Query) -> Bool {
      generation == other.generation && channel == other.channel && agent == other.agent
        && search == other.search && split == other.split
    }
  }

  @Published private var sections: [ConversationListPart: ConversationPages] = [:]
  @Published private(set) var query: Query?
  @Published var expanded = false
  private var revision: UUID?
  private var inFlight: Set<ConversationListPart> = []
  private var refreshAgain: Set<ConversationListPart> = []
  private var pending: Task<Void, Never>?
  typealias Read = @MainActor (String) async throws -> ChatValue

  var ongoing: ConversationPages { sections[.ongoing] ?? ConversationPages() }
  var chats: ConversationPages { sections[query?.split == true ? .chats : .ordinary] ?? ConversationPages() }
  var chatRows: [ChatValue] {
    let excluded = Set(ongoing.rows.map(\.id))
    return chats.rows.filter { !excluded.contains($0.id) }
  }
  func fold(_ part: ConversationListPart) -> ConversationPages { sections[part] ?? ConversationPages() }
  var running: Bool { sections.values.contains { $0.rows.contains { $0["activeRun"] != .null } } }
  var empty: Bool {
    chats.settled && chats.cursor == nil && chats.rows.isEmpty
      && (query?.split != true || ongoing.settled && ongoing.rows.isEmpty && ongoing.cursor == nil)
      && (query?.split != false || ConversationListPart.folds.allSatisfy { fold($0).settled && fold($0).rows.isEmpty })
  }

  func stop() {
    pending?.cancel()
    pending = nil
    inFlight.removeAll()
    refreshAgain.removeAll()
    revision = nil
    for part in Array(sections.keys) { sections[part]?.loading = false }
  }

  func start(_ next: Query, cached: (String) -> ChatValue? = { _ in nil }, read: @escaping Read) async {
    guard !Task.isCancelled else { return }
    stop()
    let request = UUID()
    revision = request
    if next != query {
      if query?.matches(next) != true {
        expanded = false
        sections.removeAll()
        let parts: [ConversationListPart] = next.split ? [.ongoing, .chats] : [.ordinary] + ConversationListPart.folds
        for part in parts {
          let path = part.path(agent: next.agent, search: next.search, cursor: nil)
          guard let page = cached(path) else { continue }
          var seed = ConversationPages()
          do { try seed.append(page, part: part, agent: next.agent) } catch { continue }
          sections[part] = seed
        }
      }
      query = next
    }
    if !next.search.isEmpty {
      do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
    }
    guard query == next, revision == request else { return }
    await refresh(read)
  }

  func schedule(_ read: @escaping Read) {
    guard revision != nil, pending == nil else { return }
    pending = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(220)) } catch { return }
      self?.pending = nil
      await self?.refresh(read)
    }
  }

  func refresh(_ read: @escaping Read) async {
    guard let query, !Task.isCancelled else { return }
    async let plain: Void = load(query.split ? .chats : .ordinary, read: read)
    if query.split {
      await load(.ongoing, read: read)
    } else {
      for part in ConversationListPart.folds { await load(part, read: read) }
    }
    await plain
  }

  func load(_ part: ConversationListPart, append: Bool = false, read: @escaping Read) async {
    guard let query, let request = revision, !Task.isCancelled else { return }
    let before = sections[part] ?? ConversationPages()
    if inFlight.contains(part) {
      if !append { refreshAgain.insert(part) }
      return
    }
    guard !append || before.cursor != nil else { return }
    var next = append ? before : ConversationPages()
    inFlight.insert(part)
    if append || before.depth == 0 { sections[part, default: ConversationPages()].loading = true }
    do {
      let count = append ? 1 : max(1, before.depth)
      for _ in 0..<count {
        let path = part.path(agent: query.agent, search: query.search, cursor: next.cursor)
        let page = try await read(path)
        guard request == revision else { return }
        try Task.checkCancellation()
        try next.append(page, part: part, agent: query.agent)
        if next.cursor == nil { break }
      }
      // A poll refreshes the known pages only. The next one can still be missing.
      next.retryAppend = !append && before.retryAppend && next.cursor != nil && next.cursor == before.cursor
      next.failed = next.retryAppend
      sections[part] = next
    } catch {
      guard request == revision else { return }
      var retained = before
      if !Task.isCancelled {
        retained.failed = true
        retained.retryAppend = append || before.retryAppend
        if let failure = error as? ChatFailure, failure.refusedDefinitively {
          retained.rows = []
          retained.cursor = nil
          retained.retryAppend = false
        }
      }
      sections[part] = retained
    }
    inFlight.remove(part)
    if refreshAgain.remove(part) != nil { await load(part, read: read) }
  }
}

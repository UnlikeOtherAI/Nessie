import NessieUI
import SwiftUI

/// A list the server pages by cursor. Give it `.id` of its filters: a cursor means nothing in another result.
struct AdvancedServerPages<Content: View>: View {
  let session: AdminSession
  let path: String
  let query: [(String, String?)]
  let version: Int
  let failure: String
  /// The most rows the server gives at once.
  let most: Int
  /// For a server that only gives the next cursor: the way back is the cursors already used.
  let keepsTrail: Bool
  let content: ([ChatValue]) -> Content
  @State private var cursor: String?
  @State private var trail = [String?]()
  @State private var backward = false
  @State private var page = 1
  @State private var pageSize = 25

  init(
    session: AdminSession, path: String, query: [(String, String?)] = [], version: Int = 0, failure: String,
    most: Int = 100, keepsTrail: Bool = false, @ViewBuilder content: @escaping ([ChatValue]) -> Content
  ) {
    self.session = session
    self.path = path
    self.query = query
    self.version = version
    self.failure = failure
    self.most = most
    self.keepsTrail = keepsTrail
    self.content = content
  }

  private var address: String {
    let direction: String? = keepsTrail ? nil : backward ? "backward" : "forward"
    return advancedPath(path, query + [
      ("direction", direction), ("limit", String(pageSize)), ("cursor", cursor)
    ])
  }

  var body: some View {
    AdvancedRead(
      key: address, version: version, failure: failure, load: { try await session.page(address) },
      content: { answer in
        content(answer["data"].items)
        pager(answer["meta"])
      })
  }

  private func pager(_ meta: ChatValue) -> some View {
    let total = meta["total"].advancedNumber.map { Int($0) }
    let more = meta["hasMore"].yes
    let counted = total.map { max(1, ($0 + pageSize - 1) / pageSize) }
    return AdminPager(
      page: page, pageCount: more ? max(page + 1, counted ?? 0) : page, total: total, pageSize: pageSize,
      onPage: { next in
        let forward = next > page
        if keepsTrail, !forward {
          cursor = trail.popLast().flatMap { $0 }
          page = next
          return
        }
        let target = meta[forward ? "nextCursor" : "prevCursor"].text
        if target.isEmpty {
          if !forward { first() }
          return
        }
        if keepsTrail { trail.append(cursor) }
        cursor = target
        backward = !forward
        page = next
      },
      onPageSize: {
        pageSize = min($0, most)
        first()
      })
  }

  private func first() {
    cursor = nil
    trail = []
    backward = false
    page = 1
  }
}

/// Who a record names: a person, an agent or a part of Nessie. An id nobody knows is shown short, never left out.
struct AdvancedActors {
  let people: [String: String]
  let agents: [String: String]

  static func read(_ session: AdminSession) async -> AdvancedActors {
    async let users = try? session.get("/api/v1/identity/users")
    async let agents = try? session.get("/api/v1/agents?scope=all")
    async let assistant = try? session.get("/api/v1/messaging/personal-assistant")
    async let retired = try? session.get("/api/v1/agents/retired-identities")
    var people = [String: String]()
    for person in await users?.items ?? [] {
      people[person.id] = person["displayName"].text.advancedFilled ?? person["email"].text
    }
    var named = [String: String]()
    for agent in await agents?.items ?? [] { named[agent.id] = agent["name"].text }
    if let own = await assistant?["agent"], !own.id.isEmpty { named[own.id] = own["name"].text }
    for id in await retired?.items ?? [] { named[id.text] = adminText("common.retiredAgent") }
    return AdvancedActors(people: people, agents: named)
  }

  func name(_ kind: String, _ id: String) -> String {
    if kind == "user" { return people[id]?.advancedFilled ?? String(id.prefix(8)) }
    if let known = agents[id]?.advancedFilled ?? people[id]?.advancedFilled { return known }
    return UUID(uuidString: id) == nil ? id : String(id.prefix(8))
  }

  static func kind(_ kind: String) -> String {
    switch kind {
    case "user": return adminText("common.actorKind.person")
    case "agent": return adminText("common.actorKind.agent")
    case "service": return adminText("common.actorKind.service")
    case "system": return adminText("common.actorKind.system")
    default: return kind
    }
  }
}

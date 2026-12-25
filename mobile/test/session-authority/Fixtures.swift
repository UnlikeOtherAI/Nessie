import Foundation

/// Everything the server and the store were asked to do, in order.
final class Journal: @unchecked Sendable {
  private let lock = NSLock()
  private var entries: [String] = []
  func add(_ entry: String) { lock.withLock { entries.append(entry) } }
  var all: [String] { lock.withLock { entries } }
  func clear() { lock.withLock { entries = [] } }
}

final class MemoryStore: CredentialStore, @unchecked Sendable {
  private let lock = NSLock()
  private var items: [AccountSlot: String] = [:]
  private var last: AccountSlot?
  private var broken = false
  private let journal: Journal

  init(_ journal: Journal, _ items: [AccountSlot: String] = [:], last: AccountSlot? = nil) {
    self.journal = journal
    self.items = items
    self.last = last
  }

  var refusesWrites: Bool {
    get { lock.withLock { broken } }
    set { lock.withLock { broken = newValue } }
  }
  var held: [AccountSlot: String] { lock.withLock { items } }

  func read(_ slot: AccountSlot) throws -> String? { lock.withLock { items[slot] } }
  func write(_ credential: String, for slot: AccountSlot) throws {
    if refusesWrites { throw SessionFailure(code: "FULL") }
    lock.withLock { items[slot] = credential }
    journal.add("store " + credential)
  }
  func remove(_ slot: AccountSlot) throws {
    lock.withLock { items[slot] = nil }
    journal.add("remove " + slot.key)
  }
  func slots() throws -> [AccountSlot] { lock.withLock { Array(items.keys) } }
  func lastUsed() throws -> AccountSlot? { lock.withLock { last } }
  func setLastUsed(_ slot: AccountSlot) throws { lock.withLock { last = slot } }
}

final class ScriptedServer: SessionTransport, @unchecked Sendable {
  typealias Script = @Sendable (URLRequest, Int) async throws -> TransportReply
  private let lock = NSLock()
  private var script: Script = { _, _ in throw TransportFailure.unsent }
  private var received: [URLRequest] = []
  private let journal: Journal

  init(_ journal: Journal) { self.journal = journal }

  var requests: [URLRequest] { lock.withLock { received } }

  /// Counts requests from one again.
  func answers(_ next: @escaping Script) {
    lock.withLock {
      script = next
      received = []
    }
  }

  func send(_ request: URLRequest) async throws -> TransportReply {
    let (script, count) = lock.withLock { () -> (Script, Int) in
      received.append(request)
      return (self.script, received.count)
    }
    journal.add((request.httpMethod ?? "") + " " + (request.url?.path ?? ""))
    return try await script(request, count)
  }
}

final class Clock: @unchecked Sendable {
  private let lock = NSLock()
  private var seconds: TimeInterval = 1_000
  var now: TimeInterval { lock.withLock { seconds } }
  func advance(_ by: TimeInterval) { lock.withLock { seconds += by } }
}

/// One phone: its store, its server and what it told JavaScript.
struct Phone {
  let journal = Journal()
  let clock = Clock()
  let store: MemoryStore
  let server: ScriptedServer
  let events = Events()
  let authority: SessionAuthority

  init(_ items: [AccountSlot: String] = [:], last: AccountSlot? = nil) throws {
    let store = MemoryStore(journal, items, last: last)
    let server = ScriptedServer(journal)
    let clock = clock
    let events = events
    self.store = store
    self.server = server
    authority = SessionAuthority(
      transport: server,
      host: SessionHost(
        now: { clock.now }, pause: { clock.advance($0) }, keepAwake: { return {} },
        note: { precondition(!$0.contains("cred-") && !$0.contains("bearer-")) }),
      makeStore: { _ in store })
    authority.bearers.origins = try SessionOrigins(api: "https://api.test", admin: "https://app.test/")
    authority.bearers.listen { events.add($0) }
  }
}

final class Events: @unchecked Sendable {
  private let lock = NSLock()
  private var heard: [SessionOutcome] = []
  func add(_ outcome: SessionOutcome) { lock.withLock { heard.append(outcome) } }
  var all: [SessionOutcome] { lock.withLock { heard } }
}

func slot(_ name: String) -> AccountSlot {
  guard let slot = AccountSlot(name: name) else { preconditionFailure("Not a slot: " + name) }
  return slot
}

func reply(
  _ status: Int, _ body: [String: Any] = [:], cookies: [String] = [], retryAfter: String? = nil
) throws -> TransportReply {
  let headers = cookies.map { $0 + "; Path=/api/auth; HttpOnly; Secure" }
  return TransportReply(
    status: status, body: try JSONSerialization.data(withJSONObject: body),
    setCookie: headers.isEmpty ? nil : headers.joined(separator: ", "),
    retryAfter: retryAfter)
}

func refusal(
  _ status: Int, _ code: String, cookies: [String] = [], retryAfter: String? = nil
) throws -> TransportReply {
  try reply(status, ["error": ["code": code, "message": "Synthetic"]], cookies: cookies, retryAfter: retryAfter)
}

/// `team` is both the local team and the provider's active one.
func session(_ token: String, user: String = "ada", team: String = "red") -> [String: Any] {
  ["data": ["token": token, "me": [
    "user": ["id": user], "context": ["organizationId": "org-" + team, "teamId": team],
    "uoaTeams": [
      ["organizationId": "org-" + team, "teamId": team, "active": true],
      ["organizationId": "org-other", "teamId": "other", "active": false]
    ]
  ] as [String: Any]] as [String: Any]]
}

extension URLRequest {
  func header(_ name: String) -> String { value(forHTTPHeaderField: name) ?? "" }
  var fields: [String: Any] {
    httpBody.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } ?? [:]
  }
}

extension SessionOutcome {
  var session: SignedInSession? {
    if case .signedIn(let session) = self { return session }
    return nil
  }
}

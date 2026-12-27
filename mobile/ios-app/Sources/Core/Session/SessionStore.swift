import Foundation
import NessieSession

public struct APIFailure: Error, Sendable {
  public let status: Int
  public let code: String?
  public let retryAfter: String?
}

public struct SessionEndedError: Error, Sendable {}

/// Authenticated HTTP client against `apiOrigin` backed by `SessionAuthority.shared` with automatic
/// single-flight bearer renewal on HTTP 401.
@MainActor
public final class SessionHTTPClient {
  private let config: AppConfig
  private weak var store: SessionStore?
  private let urlSession: URLSession

  public init(config: AppConfig, store: SessionStore) {
    self.config = config
    self.store = store
    let sessionConfig = URLSessionConfiguration.default
    sessionConfig.httpCookieStorage = nil
    sessionConfig.httpShouldSetCookies = false
    sessionConfig.timeoutIntervalForRequest = 30
    self.urlSession = URLSession(configuration: sessionConfig)
  }

  public func send(
    _ path: String,
    method: String = "GET",
    body: Any? = nil,
    extraHeaders: [String: String] = [:]
  ) async throws -> (data: Data, response: HTTPURLResponse) {
    guard let session = store?.session else { throw SessionEndedError() }
    let first = try await perform(path: path, method: method, body: body, token: session.token, headers: extraHeaders)
    if first.response.statusCode == 401 {
      if let renewed = await NessieSessionHost.renewBearer(session.token) {
        return try await perform(path: path, method: method, body: body, token: renewed, headers: extraHeaders)
      }
    }
    return first
  }

  public func readData(_ path: String, method: String = "GET", body: Any? = nil) async throws -> JSONValue {
    let (data, response) = try await send(path, method: method, body: body)
    let parsed = JSONValue.decode(data)
    if (200...299).contains(response.statusCode) {
      return parsed["data"].isNull ? parsed : parsed["data"]
    }
    let code = parsed["error"]["code"].stringValue ?? parsed["code"].stringValue
    let retry = response.value(forHTTPHeaderField: "Retry-After")
    throw APIFailure(status: response.statusCode, code: code, retryAfter: retry)
  }

  public func readTotal(_ path: String) async throws -> Int {
    let (data, response) = try await send(path)
    let parsed = JSONValue.decode(data)
    if (200...299).contains(response.statusCode) {
      if !parsed["meta"]["total"].isNull { return parsed["meta"]["total"].intValue }
      if !parsed["total"].isNull { return parsed["total"].intValue }
      return parsed["data"]["total"].intValue
    }
    let code = parsed["error"]["code"].stringValue
    let retry = response.value(forHTTPHeaderField: "Retry-After")
    throw APIFailure(status: response.statusCode, code: code, retryAfter: retry)
  }

  public func readPublic(
    _ path: String, method: String = "GET", body: Any? = nil
  ) async throws -> (JSONValue, HTTPURLResponse) {
    let (data, response) = try await perform(path: path, method: method, body: body, token: nil, headers: [:])
    return (JSONValue.decode(data), response)
  }

  private func perform(
    path: String, method: String, body: Any?, token: String?, headers: [String: String]
  ) async throws -> (data: Data, response: HTTPURLResponse) {
    let urlString = path.hasPrefix("http://") || path.hasPrefix("https://") ? path : config.apiOrigin + path
    guard let url = URL(string: urlString) else { throw URLError(.badURL) }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    for (key, value) in headers { request.setValue(value, forHTTPHeaderField: key) }
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let (data, rawResponse) = try await urlSession.data(for: request)
    guard let http = rawResponse as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (data, http)
  }
}

/// Pure-Swift session store backed directly by `NessieSessionHost` (`SessionAuthority.shared`).
@MainActor
public final class SessionStore: ObservableObject {
  public struct Change {
    public let previous: SessionState
    public let next: SessionState
    public let retired: String?
  }

  private static let retrySeconds: [TimeInterval] = [2, 5, 15, 30, 60]

  @Published public private(set) var state: SessionState = .restoring
  public var session: SignedInSession? { state.session }
  public lazy var http: SessionHTTPClient = SessionHTTPClient(config: config, store: self)

  private let config: AppConfig
  private var listeners: [(UUID, (Change) -> Void)] = []
  private var retryTask: Task<Void, Never>?
  private var attempts = 0
  private var currentSlot: String?
  private var listedAccounts: [SignedInAccount] = []
  private var listening = false

  public init(config: AppConfig) {
    self.config = config
  }

  public func configure() {
    try? NessieSessionHost.configure(apiOrigin: config.apiOrigin, adminOrigin: config.adminOrigin)
    guard !listening else { return }
    listening = true
    NessieSessionHost.listen { [weak self] outcomeJSON in
      Task { @MainActor [weak self] in
        self?.settle(SessionOutcome.parse(outcomeJSON))
      }
    }
  }

  @discardableResult
  public func subscribe(_ listener: @escaping (Change) -> Void) -> () -> Void {
    let id = UUID()
    listeners.append((id, listener))
    return { [weak self] in
      self?.listeners.removeAll { $0.0 == id }
    }
  }

  @discardableResult
  public func restore(slot: String? = nil) async -> SessionOutcome {
    stopRetry()
    currentSlot = slot
    if state.session == nil { move(to: .restoring) }
    do {
      let json = try await NessieSessionHost.restore(slot: slot ?? "last")
      let outcome = SessionOutcome.parse(json)
      settle(outcome)
      return outcome
    } catch {
      let fallback = SessionOutcome.unavailable(status: nil, retryAfterSeconds: nil)
      settle(fallback)
      return fallback
    }
  }

  public func retryNow() {
    if case .unavailable = state {
      Task { _ = await restore(slot: currentSlot) }
    }
  }

  public func exchange(
    providerID: String, code: String, codeVerifier: String, redirectURI: String,
    locale: String? = nil, theme: String? = nil, organizationID: String? = nil,
    expectedTeamOrgID: String? = nil, expectedTeamID: String? = nil, addAccount: Bool = false
  ) async -> SessionOutcome {
    do {
      let json = try await NessieSessionHost.exchange(
        providerID: providerID, code: code, codeVerifier: codeVerifier, redirectURI: redirectURI,
        locale: locale, theme: theme, organizationID: organizationID,
        expectedTeamOrgID: expectedTeamOrgID, expectedTeamID: expectedTeamID, addAccount: addAccount
      )
      let outcome = SessionOutcome.parse(json)
      if case .signedIn(let signed) = outcome {
        settle(outcome)
        if expectedTeamID == nil { await endEarlierSignIns(of: signed) }
      }
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func signInWithPassword(email: String, password: String, addAccount: Bool) async -> SessionOutcome {
    do {
      let json = try await NessieSessionHost.signInWithPassword(
        email: email, password: password, addAccount: addAccount
      )
      let outcome = SessionOutcome.parse(json)
      if case .signedIn(let signed) = outcome {
        settle(outcome)
        await endEarlierSignIns(of: signed)
      }
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func bootstrap(token: String, displayName: String, email: String, password: String) async -> SessionOutcome {
    do {
      let json = try await NessieSessionHost.bootstrap(
        token: token, displayName: displayName, email: email, password: password
      )
      let outcome = SessionOutcome.parse(json)
      if case .signedIn = outcome { settle(outcome) }
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func redeemCode(_ code: String) async -> SessionOutcome {
    do {
      let json = try await NessieSessionHost.redeemCode(code)
      let outcome = SessionOutcome.parse(json)
      if case .signedIn = outcome { settle(outcome) }
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func switchTeam(_ choice: TeamChoice) async -> SessionOutcome {
    do {
      let json: String
      switch choice {
      case .local(let orgID, let projectID, let teamID):
        json = try await NessieSessionHost.switchTeamLocal(
          organizationID: orgID, projectID: projectID, teamID: teamID
        )
      case .uoa(let orgID, let teamID):
        json = try await NessieSessionHost.switchTeamUOA(organizationID: orgID, teamID: teamID)
      }
      let outcome = SessionOutcome.parse(json)
      if case .signedIn = outcome { settle(outcome) }
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func saveLocale(_ locale: String) async -> SessionOutcome {
    do {
      let json = try await NessieSessionHost.saveLocale(locale)
      let outcome = SessionOutcome.parse(json)
      settle(outcome)
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func switchAccount(slot: String) async -> SessionOutcome {
    do {
      let json = try await NessieSessionHost.restore(slot: slot)
      let outcome = SessionOutcome.parse(json)
      if case .signedIn = outcome { settle(outcome) }
      return outcome
    } catch {
      return .unavailable(status: nil, retryAfterSeconds: nil)
    }
  }

  public func accounts() async -> [SignedInAccount] {
    let all = await fetchAllSignIns()
    let open = session
    var byUser: [String: SignedInAccount] = [:]
    for account in all {
      if byUser[account.userID] == nil || (open != nil && account.slot == open?.slot) {
        byUser[account.userID] = account
      }
    }
    return Array(byUser.values)
  }

}

extension SessionStore {
  public func signOut(slot: String) async {
    guard let open = session, open.slot == slot else {
      try? await NessieSessionHost.signOut(slot: slot)
      return
    }
    stopRetry()
    move(to: .restoring)
    async let primarySignOut: Void = { try? await NessieSessionHost.signOut(slot: slot) }()
    let fetched = await fetchAllSignIns()
    let others = (fetched.isEmpty ? listedAccounts : fetched).filter { $0.slot != slot }
    let personID = open.me.userID
    for duplicate in others where duplicate.userID == personID {
      try? await NessieSessionHost.signOut(slot: duplicate.slot)
    }
    if let next = others.first(where: { $0.userID != personID }) {
      _ = await restore(slot: next.slot)
    } else {
      move(to: .signedOut(code: nil))
    }
    listedAccounts = []
    _ = await primarySignOut
  }

  public func learnMe(generation: String, me: MeResponse) {
    guard var open = session, open.generation == generation,
          open.me.userID == me.userID,
          open.me.organizationID == me.organizationID,
          open.me.teamID == me.teamID else { return }
    open.me = me
    move(to: .signedIn(open))
  }

  public func refreshMe() async {
    guard let open = session else { return }
    let gen = open.generation
    if let data = try? await http.readData("/api/auth/me") {
      learnMe(generation: gen, me: MeResponse(raw: data))
    }
  }

  public func savePreferences(_ patch: [String: Any]) async throws {
    guard let open = session else { throw SessionEndedError() }
    let gen = open.generation
    let optimistic = open.me.withUpdatedPreferences(patch.mapValues(JSONValue.fromAny))
    learnMe(generation: gen, me: optimistic)
    do {
      _ = try await http.readData("/api/v1/identity/users/me/preferences", method: "PATCH", body: patch)
      await refreshMe()
    } catch {
      learnMe(generation: gen, me: open.me)
      throw error
    }
  }

  public func saveSectionOrder(_ order: [String]) async throws {
    guard let open = session else { throw SessionEndedError() }
    let gen = open.generation
    let teamID = open.me.teamID
    var navSections = open.me.preferences["navigationSections"].objectValue
    navSections[teamID] = .array(order.map(JSONValue.string))
    learnMe(generation: gen, me: open.me.withUpdatedPreferences(["navigationSections": .object(navSections)]))
    do {
      _ = try await http.readData(
        "/api/auth/me/navigation-sections", method: "PATCH", body: ["teamId": teamID, "order": order]
      )
      await refreshMe()
    } catch {
      learnMe(generation: gen, me: open.me)
      throw error
    }
  }

  private func fetchAllSignIns() async -> [SignedInAccount] {
    guard let json = try? await NessieSessionHost.accounts() else { return [] }
    let parsed = JSONValue.decode(json)
    let items: [SignedInAccount] = parsed.arrayValue.compactMap { row in
      let slot = row["slot"].stringValue ?? "original"
      let uid = row["user"]["id"].text
      guard !uid.isEmpty else { return nil }
      return SignedInAccount(slot: slot, raw: row)
    }
    listedAccounts = items
    return items
  }

  private func endEarlierSignIns(of signed: SignedInSession) async {
    let all = await fetchAllSignIns()
    guard all.contains(where: { $0.slot == signed.slot }) else { return }
    for dup in all where dup.userID == signed.me.userID && dup.slot != signed.slot {
      try? await NessieSessionHost.signOut(slot: dup.slot)
    }
  }

  private func settle(_ outcome: SessionOutcome) {
    switch outcome {
    case .signedIn(let signed):
      stopRetry()
      attempts = 0
      currentSlot = signed.slot
      move(to: .signedIn(signed))
    case .unavailable(let status, let retryAfter):
      if state.session == nil { scheduleRetry(status: status, retryAfter: retryAfter) }
    case .signedOut(let code):
      stopRetry()
      move(to: .signedOut(code: code))
    case .refused(let code):
      stopRetry()
      move(to: .refused(code: code))
    case .reauthorise(let code, let orgID, let teamID):
      stopRetry()
      move(to: .reauthorise(code: code, organizationID: orgID, teamID: teamID))
    }
  }

  private func scheduleRetry(status: Int?, retryAfter: Int?) {
    stopRetry()
    let step = Self.retrySeconds[min(attempts, Self.retrySeconds.count - 1)]
    attempts += 1
    let delay = max(step, TimeInterval(retryAfter ?? 0))
    move(to: .unavailable(status: status, retryAt: Date().addingTimeInterval(delay)))
    retryTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(delay))
      guard let self, !Task.isCancelled else { return }
      self.retryNow()
    }
  }

  private func stopRetry() {
    retryTask?.cancel()
    retryTask = nil
  }

  private func move(to next: SessionState) {
    let previous = state
    state = next
    let beforeGen = previous.generation
    let retired = (beforeGen != nil && beforeGen != next.generation) ? beforeGen : nil
    let change = Change(previous: previous, next: next, retired: retired)
    for (_, listener) in listeners { listener(change) }
  }
}

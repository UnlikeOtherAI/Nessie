import Foundation

/// What the authority needs from the device, so that a test can stand in for it.
struct SessionHost: Sendable {
  /// Seconds from any fixed point. It keeps counting while the device sleeps.
  let now: @Sendable () -> TimeInterval
  let pause: @Sendable (TimeInterval) async -> Void
  /// Asks for time to finish when the app leaves the screen. The answer gives that time back.
  let keepAwake: @Sendable () async -> (@Sendable () -> Void)
  /// A fixed sentence for the log. It never carries a value.
  let note: @Sendable (String) -> Void
}

/// Owns every refresh credential of this app and makes every call that carries one.
///
/// Rotation is the danger here. The server retires a credential when it hands out the next one, so the
/// next one is stored before anybody sees the bearer that came with it, and calls run one at a time.
/// A caller that goes away cannot stop a rotation half way: each call runs in a task of its own.
public actor SessionAuthority {
  struct Place {
    let origins: SessionOrigins
    let store: any CredentialStore
  }
  private struct Rotation {
    let id: UUID
    let slot: AccountSlot
    let task: Task<SessionOutcome, Never>
  }
  static let accountLimit = 6
  /// How long to wait when the server refuses for frequency without saying for how long.
  static let defaultLimit = 600
  private static let replayPauses: [TimeInterval] = [0.5, 2]

  let transport: any SessionTransport
  let host: SessionHost
  private let makeStore: @Sendable (SessionOrigins) -> any CredentialStore
  nonisolated let bearers = SessionBearers()

  private var active: Place?
  var current: SignedInSession?
  /// Rotated credentials the device has not been able to store yet.
  var unsaved: [AccountSlot: String] = [:]
  private var limits: [AccountSlot: TimeInterval] = [:]
  private var tail: Task<Void, Never>?
  private var joinable: Rotation?

  init(transport: any SessionTransport, host: SessionHost,
       makeStore: @escaping @Sendable (SessionOrigins) -> any CredentialStore) {
    self.transport = transport
    self.host = host
    self.makeStore = makeStore
  }

  // MARK: What native screens use

  /// True when this session issued the bearer, now or before its last renewal.
  public nonisolated func issued(_ bearer: String) -> Bool { bearers.generation(of: bearer) != nil }

  /// A newer bearer for the same person and team, or nil. Simultaneous refusals share one rotation.
  public func renew(_ rejected: String) async -> String? {
    if let newer = replacement(for: rejected) { return newer }
    guard let session = current, session.token == rejected else { return nil }
    _ = await refreshing(session.slot, rejected: rejected).value
    return replacement(for: rejected)
  }

  private func replacement(for rejected: String) -> String? {
    guard let session = current, session.token != rejected,
      bearers.generation(of: rejected) == session.generation else { return nil }
    return session.token
  }

  // MARK: What JavaScript uses

  /// No slot is the current account, or the one last used on this device. An account the person
  /// signed out of stays signed out: no other account opens in its place.
  func restore(_ slot: AccountSlot?) async -> SessionOutcome {
    guard let place = place() else { return .offline }
    do {
      let chosen = try slot ?? current?.slot ?? place.store.lastUsed() ?? .original
      return await refreshing(chosen, rejected: nil).value
    } catch {
      host.note("The last used account could not be read.")
      return .offline
    }
  }

  // MARK: One call at a time

  func place() -> Place? {
    guard let origins = bearers.origins else { return nil }
    if let active, active.origins == origins { return active }
    // Another server shares no account, credential or limit with the last one.
    current = nil
    unsaved = [:]
    limits = [:]
    let next = Place(origins: origins, store: makeStore(origins))
    active = next
    return next
  }

  func enqueue<T: Sendable>(_ work: @escaping @Sendable () async -> T) -> Task<T, Never> {
    let previous = tail
    let host = host
    let task = Task {
      await previous?.value
      let release = await host.keepAwake()
      defer { release() }
      return await work()
    }
    tail = Task { _ = await task.value }
    // A later renewal must see what this call leaves behind.
    joinable = nil
    return task
  }

  /// `rejected` is set when a native screen asked. JavaScript then hears the result as an event.
  private func refreshing(_ slot: AccountSlot, rejected: String?) -> Task<SessionOutcome, Never> {
    if let joinable, joinable.slot == slot { return joinable.task }
    let id = UUID()
    let task = enqueue { await self.runRefresh(slot, rejected: rejected, id: id) }
    joinable = Rotation(id: id, slot: slot, task: task)
    return task
  }

  private func runRefresh(_ slot: AccountSlot, rejected: String?, id: UUID) async -> SessionOutcome {
    defer { if joinable?.id == id { joinable = nil } }
    if let rejected, current?.token != rejected {
      return current.map(SessionOutcome.signedIn) ?? .signedOut(code: nil)
    }
    let outcome = await refresh(slot)
    if rejected != nil, outcome.settles { bearers.announce(outcome) }
    return outcome
  }

  // MARK: Rotation

  /// `locale` is a language the identity service has to save with this renewal.
  func refresh(_ slot: AccountSlot, locale: String? = nil) async -> SessionOutcome {
    guard let place = place() else { return .offline }
    if let wait = limit(on: slot) { return .unavailable(status: 429, retryAfter: wait) }
    let answer: SessionAnswer
    do {
      guard let credential = try credential(of: slot, in: place) else {
        if current?.slot == slot { current = nil }
        return .signedOut(code: nil)
      }
      var fields: [String: Any] = [:]
      if let locale { fields["locale"] = locale }
      let call = try SessionCall(path: "/api/auth/refresh", fields: fields)
      answer = await deliver(call, as: slot, cookies: [slot: credential], in: place, replays: 2)
    } catch {
      host.note("The credential could not be read.")
      return .offline
    }
    let kept = keep(answer.change, for: slot, in: place)
    if answer.status == 401 || answer.change == .cleared { return end(slot, code: answer.code, in: place) }
    if answer.status == 429 { limit(slot, for: answer.retryAfter) }
    guard let payload = answer.payload else { return outcome(of: answer) }
    guard kept, answer.change != nil else { return .unavailable(status: answer.status, retryAfter: nil) }
    limits[slot] = nil
    return .signedIn(admit(payload, in: slot, at: place))
  }

  /// Sends one call. When its answer is lost the server may have rotated the credential already, and
  /// answers the same call with the same successor for a minute, so the call is repeated as it was.
  func deliver(
    _ call: SessionCall, as slot: AccountSlot?, cookies: [AccountSlot: String], in place: Place, replays: Int
  ) async -> SessionAnswer {
    var attempt = 0
    while true {
      let answer = await attemptDelivery(call, as: slot, cookies: cookies, in: place)
      guard answer.uncertain, attempt < min(replays, Self.replayPauses.count) else { return answer }
      await host.pause(Self.replayPauses[attempt])
      attempt += 1
    }
  }

  private func attemptDelivery(
    _ call: SessionCall, as slot: AccountSlot?, cookies: [AccountSlot: String], in place: Place
  ) async -> SessionAnswer {
    do {
      let request = try call.request(to: place.origins, slot: slot, cookies: cookies)
      return SessionAnswer(try await transport.send(request), slot: slot)
    } catch {
      return SessionAnswer(lost: error as? TransportFailure == .lost)
    }
  }

  // MARK: Credentials

  func credential(of slot: AccountSlot, in place: Place) throws -> String? {
    if let waiting = unsaved[slot] {
      try place.store.write(waiting, for: slot)
      unsaved[slot] = nil
      return waiting
    }
    return try place.store.read(slot)
  }

  /// False when a rotated credential could not be stored. Its bearer must then stay unused; the
  /// credential waits in memory and is stored before the next call.
  func keep(_ change: CredentialChange?, for slot: AccountSlot, in place: Place) -> Bool {
    guard case .replaced(let credential) = change else { return true }
    do {
      try place.store.write(credential, for: slot)
      unsaved[slot] = nil
      return true
    } catch {
      host.note("A renewed credential could not be stored.")
      unsaved[slot] = credential
      return false
    }
  }

  func end(_ slot: AccountSlot, code: String?, in place: Place) -> SessionOutcome {
    unsaved[slot] = nil
    limits[slot] = nil
    if current?.slot == slot { current = nil }
    do {
      try place.store.remove(slot)
    } catch {
      // It is already useless: the server has ended it, and says so again if it is ever sent.
      host.note("An ended credential could not be removed.")
    }
    return .signedOut(code: code)
  }

  func admit(_ payload: SessionPayload, in slot: AccountSlot, at place: Place) -> SignedInSession {
    let previous = current
    let session = SignedInSession(
      slot: slot, token: payload.token, me: payload.me, scope: payload.scope, team: payload.team,
      generation: previous?.scope == payload.scope ? previous?.generation ?? UUID().uuidString : UUID().uuidString,
      firstSignIn: payload.firstSignIn)
    current = session
    bearers.record(session.token, generation: session.generation)
    if previous?.slot != slot {
      do {
        try place.store.setLastUsed(slot)
      } catch {
        host.note("The last used account could not be stored.")
      }
    }
    return session
  }

  // MARK: Refusals

  func limit(on slot: AccountSlot) -> Int? {
    guard let until = limits[slot] else { return nil }
    let left = until - host.now()
    return left > 0 ? Int(left.rounded(.up)) : nil
  }

  func limit(_ slot: AccountSlot, for seconds: Int?) {
    limits[slot] = host.now() + TimeInterval(seconds ?? Self.defaultLimit)
  }

  /// An answer that carries no session, for a call that leaves the current session as it was.
  func outcome(of answer: SessionAnswer, target: TeamTarget? = nil) -> SessionOutcome {
    guard let status = answer.status else { return .offline }
    if let code = answer.code, SessionAnswer.proofCodes.contains(code) {
      return .reauthorise(code: code, target: target)
    }
    if (400..<500).contains(status), status != 429, status != 408 {
      return .refused(code: answer.code ?? "HTTP_\(status)")
    }
    return .unavailable(status: status, retryAfter: status == 429 ? answer.retryAfter ?? Self.defaultLimit
      : answer.retryAfter)
  }
}

extension SessionOutcome {
  /// Everything but a passing failure changes what the app shows.
  var settles: Bool {
    if case .unavailable = self { return false }
    return true
  }
}

/// One answer of the authentication API, or none.
struct SessionAnswer: Sendable {
  /// The server wants a new proof in the system browser.
  static let proofCodes: Set<String> = ["SSO_TEAM_REAUTH_REQUIRED", "UOA_SESSION_REQUIRED", "INTERACTION_REQUIRED"]

  let status: Int?
  let body: Data
  let change: CredentialChange?
  let retryAfter: Int?
  let code: String?
  private let lost: Bool

  init(_ reply: TransportReply, slot: AccountSlot?) {
    status = reply.status
    body = reply.body
    change = slot.flatMap { SetCookie.change(of: $0, in: reply.setCookie) }
    retryAfter = reply.retryAfter.flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }.map { max($0, 1) }
    let root = (200..<300).contains(reply.status)
      ? nil : (try? JSONSerialization.jsonObject(with: reply.body)) as? [String: Any]
    code = (root?["error"] as? [String: Any])?["code"] as? String
    lost = false
  }

  init(lost: Bool) {
    status = nil
    body = Data()
    change = nil
    retryAfter = nil
    code = nil
    self.lost = lost
  }

  /// The server may have acted, and this answer does not say what became of the credential.
  var uncertain: Bool {
    guard let status else { return lost }
    return change == nil && [500, 502, 504].contains(status)
  }

  var payload: SessionPayload? {
    guard let status, (200..<300).contains(status) else { return nil }
    return SessionPayload(body)
  }
}

/// The part of the session that is read without waiting: which server, and which bearers are its own.
final class SessionBearers: @unchecked Sendable {
  /// Screens replace their bearer at the first refusal, so only a few old ones are ever asked about.
  private static let remembered = 32
  private let lock = NSLock()
  private var configured: SessionOrigins?
  private var bearers: [(token: String, generation: String)] = []
  private var listener: (@Sendable (SessionOutcome) -> Void)?

  var origins: SessionOrigins? {
    get { lock.withLock { configured } }
    set { lock.withLock { configured = newValue } }
  }

  func record(_ token: String, generation: String) {
    lock.withLock {
      bearers.append((token, generation))
      if bearers.count > Self.remembered { bearers.removeFirst() }
    }
  }

  func generation(of token: String) -> String? {
    lock.withLock { bearers.last { $0.token == token }?.generation }
  }

  func listen(_ next: (@Sendable (SessionOutcome) -> Void)?) {
    lock.withLock { listener = next }
  }

  func announce(_ outcome: SessionOutcome) {
    let heard = lock.withLock { listener }
    heard?(outcome)
  }
}

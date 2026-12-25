import Foundation

private final class MemorySecrets: SecretStore, @unchecked Sendable {
  private let lock = NSLock()
  private var items: [SecretName: String] = [:]
  var held: [SecretName: String] { lock.withLock { items } }
  func read(_ name: SecretName) throws -> String? { lock.withLock { items[name] } }
  func write(_ secret: String, as name: SecretName) throws { lock.withLock { items[name] = secret } }
  func remove(_ name: SecretName) throws { lock.withLock { items[name] = nil } }
}

/// What JavaScript may keep: a closed list of names, a sign-in that is given out once, and nothing left
/// of an earlier install.
enum SecretChecks {
  private static let state = String(repeating: "a", count: 64)
  private static let record = "{\"codeVerifier\":\"" + String(repeating: "v", count: 64) + "\"}"

  static func run() async throws {
    try await checkNames()
    try await checkSignIn()
    try await checkExpiry()
    try checkEarlierInstall()
  }

  private static func keep(_ store: MemorySecrets, _ clock: Clock = Clock()) -> SecretKeep {
    SecretKeep(now: { Date(timeIntervalSince1970: clock.now) }, store: { store })
  }

  private static func refuses(_ code: String, _ work: () async throws -> Void) async throws {
    do {
      try await work()
      preconditionFailure("Accepted what it had to refuse with " + code)
    } catch let failure as SessionFailure { precondition(failure.code == code) }
  }

  private static func checkNames() async throws {
    let store = MemorySecrets()
    let keep = keep(store)
    let proof = String(repeating: "p", count: 43)
    try await keep.keepPushKey("push-ownership-proof", value: proof)
    let kept = try await keep.pushKey("push-ownership-proof")
    let absent = try await keep.pushKey("push-recovery-key")
    precondition(kept == proof && absent == nil)

    // A credential is stored under one of these, in the other service. The pending sign-in needs its state.
    try await keep.startSignIn(state: state, record: record)
    let before = store.held
    for name in ["original", "last", "00000000000000ab", "https://api.test#original", "", "pending-sign-in"] {
      try await refuses("UNKNOWN_SECRET") { _ = try await keep.pushKey(name) }
      try await refuses("UNKNOWN_SECRET") { try await keep.keepPushKey(name, value: proof) }
    }
    precondition(store.held == before)
    precondition(SecretName.allCases.allSatisfy { AccountSlot(key: $0.rawValue) == nil && $0.rawValue != "last" })
    precondition(KeychainService.secrets.rawValue != KeychainService.credentials.rawValue)
    try await refuses("INVALID_SECRET") { try await keep.keepPushKey("push-recovery-key", value: "short") }
    try await refuses("INVALID_SECRET") { try await keep.startSignIn(state: "short", record: record) }
  }

  private static func checkSignIn() async throws {
    let store = MemorySecrets()
    let keep = keep(store)
    try await keep.startSignIn(state: state, record: record)
    let stray = try await keep.claimSignIn(state: String(repeating: "b", count: 64))
    precondition(stray == nil && store.held[.pendingSignIn] != nil, "A stray return ends nothing")

    async let first = keep.claimSignIn(state: state)
    async let second = keep.claimSignIn(state: state)
    let claimed = try await [first, second].compactMap { $0 }
    precondition(claimed == [record] && store.held.isEmpty, "One return gets the verifier")

    let next = String(repeating: "c", count: 64)
    try await keep.startSignIn(state: state, record: record)
    try await keep.startSignIn(state: next, record: record)
    let replaced = try await keep.claimSignIn(state: state)
    precondition(replaced == nil, "A new sign-in takes the place of the last one")
    try await keep.dropSignIn(state: state)
    precondition(store.held[.pendingSignIn] != nil)
    try await keep.dropSignIn(state: next)
    precondition(store.held.isEmpty)
  }

  private static func checkExpiry() async throws {
    let store = MemorySecrets()
    let clock = Clock()
    let keep = keep(store, clock)
    try await keep.startSignIn(state: state, record: record)
    clock.advance(SecretKeep.signInLifetime - 1)
    let inTime = try await keep.claimSignIn(state: state)
    precondition(inTime == record)
    for wait in [SecretKeep.signInLifetime, -1] {
      try await keep.startSignIn(state: state, record: record)
      clock.advance(wait)
      let late = try await keep.claimSignIn(state: state)
      precondition(late == nil && store.held.isEmpty, "An expired sign-in is refused and removed")
    }
    try store.write("not a sign-in", as: .pendingSignIn)
    let unreadable = try await keep.claimSignIn(state: state)
    precondition(unreadable == nil && store.held.isEmpty)
  }

  private static func checkEarlierInstall() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let mark = folder.appendingPathComponent("installed")
    let locked = SessionFailure(code: "LOCKED")
    do {
      try EarlierInstall(mark: mark, removeAll: { if $0 == .secrets { throw locked } }).forget()
      preconditionFailure("A service that kept its items was reported as empty")
    } catch let failure as SessionFailure { precondition(failure == locked) }

    var cleared: [KeychainService] = []
    let install = EarlierInstall(mark: mark, removeAll: { cleared.append($0) })
    try install.forget()
    precondition(Set(cleared) == Set(KeychainService.allCases), "A reinstall starts without any secret")
    try install.forget()
    precondition(cleared.count == KeychainService.allCases.count, "The same install forgets once")
  }
}

import Foundation

/// What JavaScript may keep in secure storage. There is no other name and no way to list one, so nothing
/// here can name, find or read a session credential.
enum SecretName: String, CaseIterable, Sendable {
  /// The verifier and state of a sign-in that is waiting for its browser.
  case pendingSignIn = "pending-sign-in"
  case pushRecoveryKey = "push-recovery-key"
  case pushOwnershipProof = "push-ownership-proof"

  /// The two secrets that prove this install to the push registry. The pending sign-in is not one of
  /// them: it is given out only for its own state, and once.
  static func pushKey(_ name: String) throws -> SecretName {
    guard let known = SecretName(rawValue: name), known != .pendingSignIn else {
      throw SessionFailure(code: "UNKNOWN_SECRET")
    }
    return known
  }
}

protocol SecretStore: Sendable {
  func read(_ name: SecretName) throws -> String?
  func write(_ secret: String, as name: SecretName) throws
  func remove(_ name: SecretName) throws
}

/// Keeps what JavaScript must not hold in plain storage. One call runs at a time, so two returns of the
/// same sign-in cannot both be given its verifier.
///
/// Nobody clears the push keys, not at sign-out and not when an account is removed. They belong to this
/// install and not to a person: signing out leaves the push token on the server as a tombstone, and the
/// next sign-in on this phone, by anybody, can register the token again only with one of the two
/// (api/src/services/device-token-registration.ts). `EarlierInstall` clears them after a reinstall.
actor SecretKeep {
  static let signInLifetime: TimeInterval = 600
  private static let longestSecret = 4_096

  private struct PendingSignIn: Codable {
    let state: String
    let record: String
    let startedAt: Date
  }

  private let now: @Sendable () -> Date
  private let store: @Sendable () throws -> any SecretStore

  init(now: @escaping @Sendable () -> Date, store: @escaping @Sendable () throws -> any SecretStore) {
    self.now = now
    self.store = store
  }

  /// Takes the place of a sign-in that never came back.
  func startSignIn(state: String, record: String) throws {
    try Self.check(state)
    try Self.check(record)
    let pending = PendingSignIn(state: state, record: record, startedAt: now())
    guard let text = String(bytes: try JSONEncoder().encode(pending), encoding: .utf8) else {
      throw SessionFailure(code: "INVALID_SECRET")
    }
    try store().write(text, as: .pendingSignIn)
  }

  /// The record of the sign-in that was started with this state, once. Another state leaves it where it
  /// is, so a stray or forged return cannot end a sign-in that is still under way.
  func claimSignIn(state: String) throws -> String? {
    let kept = try store()
    guard let pending = try waiting(in: kept), pending.state == state else { return nil }
    try kept.remove(.pendingSignIn)
    return pending.record
  }

  func dropSignIn(state: String) throws {
    _ = try claimSignIn(state: state)
  }

  func pushKey(_ name: String) throws -> String? { try store().read(SecretName.pushKey(name)) }

  func keepPushKey(_ name: String, value: String) throws {
    let name = try SecretName.pushKey(name)
    try Self.check(value)
    try store().write(value, as: name)
  }

  /// One that cannot be read, is older than its lifetime or comes from the future is removed.
  private func waiting(in kept: any SecretStore) throws -> PendingSignIn? {
    guard let text = try kept.read(.pendingSignIn) else { return nil }
    let pending = try? JSONDecoder().decode(PendingSignIn.self, from: Data(text.utf8))
    if let pending, (0..<Self.signInLifetime).contains(now().timeIntervalSince(pending.startedAt)) {
      return pending
    }
    try kept.remove(.pendingSignIn)
    return nil
  }

  private static func check(_ value: String) throws {
    guard value.utf8.count >= 32, value.utf8.count <= longestSecret else {
      throw SessionFailure(code: "INVALID_SECRET")
    }
  }
}

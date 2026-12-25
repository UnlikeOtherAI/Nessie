import Foundation

/// One item for each account of one API origin.
struct KeychainCredentialStore: CredentialStore {
  private static let lastUsedKey = "last"
  private let items: KeychainItems

  init(origins: SessionOrigins) { items = KeychainItems(.credentials, origins: origins) }

  func read(_ slot: AccountSlot) throws -> String? { try items.value(slot.key) }

  func write(_ credential: String, for slot: AccountSlot) throws { try items.store(credential, as: slot.key) }

  func remove(_ slot: AccountSlot) throws { try items.remove(slot.key) }

  func slots() throws -> [AccountSlot] { try items.keys().compactMap(AccountSlot.init(key:)) }

  func lastUsed() throws -> AccountSlot? { try items.value(Self.lastUsedKey).flatMap(AccountSlot.init(key:)) }

  func setLastUsed(_ slot: AccountSlot) throws { try items.store(slot.key, as: Self.lastUsedKey) }
}

/// The secrets of `SecretKeep`, in a service of their own. No name leads from here to a credential.
struct KeychainSecretStore: SecretStore {
  private let items: KeychainItems

  init(origins: SessionOrigins) { items = KeychainItems(.secrets, origins: origins) }

  func read(_ name: SecretName) throws -> String? { try items.value(name.rawValue) }
  func write(_ secret: String, as name: SecretName) throws { try items.store(secret, as: name.rawValue) }
  func remove(_ name: SecretName) throws { try items.remove(name.rawValue) }
}

import Foundation
import Security

/// The items of one Keychain service for one API origin. They stay on this device, out of backups, and
/// can be read while it is locked once it has been unlocked after a restart.
struct KeychainItems: Sendable {
  let service: KeychainService
  let origin: String

  init(_ service: KeychainService, origins: SessionOrigins) {
    self.service = service
    origin = origins.key
  }

  func value(_ key: String) throws -> String? {
    var query = item(key)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let bytes = found as? Data, let text = String(bytes: bytes, encoding: .utf8)
    else { throw Self.failure(status) }
    return text
  }

  /// Updated in place: deleting first would leave nothing if the app were closed in between.
  func store(_ text: String, as key: String) throws {
    let fields: [String: Any] = [
      kSecValueData as String: Data(text.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    ]
    var status = SecItemUpdate(item(key) as CFDictionary, fields as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(item(key).merging(fields) { _, new in new } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw Self.failure(status) }
  }

  func remove(_ key: String) throws { try Self.delete(item(key)) }

  /// The keys that hold a value.
  func keys() throws -> [String] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service.rawValue
    ]
    query[kSecReturnAttributes as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitAll
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let items = found as? [[String: Any]] else { throw Self.failure(status) }
    return items.compactMap { item in
      guard let account = item[kSecAttrAccount as String] as? String, account.hasPrefix(origin + "#") else {
        return nil
      }
      return String(account.dropFirst(origin.count + 1))
    }
  }

  /// Every item of a service, whatever its origin.
  static func removeAll(of service: KeychainService) throws {
    try delete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service.rawValue])
  }

  private func item(_ key: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service.rawValue,
      kSecAttrAccount as String: origin + "#" + key
    ]
  }

  private static func delete(_ query: [String: Any]) throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw failure(status) }
  }

  private static func failure(_ status: OSStatus) -> SessionFailure { SessionFailure(code: "KEYCHAIN_\(status)") }
}

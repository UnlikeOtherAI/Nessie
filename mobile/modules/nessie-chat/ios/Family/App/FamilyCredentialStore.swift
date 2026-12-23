import Foundation
import Security

/// Where the app keeps the one secret that outlives a launch: the renewal credential of the
/// person's sign-in. It never leaves this device and is never shown.
struct FamilyCredentialStore {
  let read: () -> String?
  let write: (String) -> Void
  let clear: () -> Void

  /// The device Keychain, readable after the first unlock so a renewal can run in the background,
  /// and never copied to another device or a backup.
  static func keychain(account: String) -> FamilyCredentialStore {
    let item: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "works.nessie.family.session",
      kSecAttrAccount as String: account,
    ]
    return FamilyCredentialStore(
      read: {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
          let bytes = result as? Data, let value = String(data: bytes, encoding: .utf8), !value.isEmpty
        else { return nil }
        return value
      },
      write: { value in
        let fresh: [String: Any] = [
          kSecValueData as String: Data(value.utf8),
          kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        if SecItemUpdate(item as CFDictionary, fresh as CFDictionary) == errSecItemNotFound {
          SecItemAdd(item.merging(fresh) { _, new in new } as CFDictionary, nil)
        }
      },
      clear: { SecItemDelete(item as CFDictionary) })
  }
}

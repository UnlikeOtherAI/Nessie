import Foundation
import Security

/// The one paired computer. The device token never leaves the Keychain or this module.
struct ComputerPairing: Codable {
    var id: String
    var name: String
    var fingerprint: String
    var deviceToken: String
    var host: String
    var port: Int
}

enum ComputerLinkStore {
    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "works.nessie.computer-link",
         kSecAttrAccount as String: "pairing"]
    }

    static func load() -> ComputerPairing? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess, let data = item as? Data else {
            return nil
        }
        return try? JSONDecoder().decode(ComputerPairing.self, from: data)
    }

    static func save(_ pairing: ComputerPairing) throws {
        let data = try JSONEncoder().encode(pairing)
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }

    static func forget() {
        SecItemDelete(query as CFDictionary)
    }
}

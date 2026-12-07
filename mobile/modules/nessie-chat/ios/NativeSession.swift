import Foundation
import Security
import WebKit

/// One-time handoff from the first iPhone Channels preview. Subsequent launches use
/// the regular account selector and its HttpOnly cookies for every screen.
@MainActor
enum NativeSessionUpgrade {
  nonisolated static func isPrepared(api: URL) -> Bool {
    guard api.scheme == "https", let host = api.host else { return true }
    let account = host + (api.port.map { ":\($0)" } ?? "")
    return UserDefaults.standard.bool(forKey: "nessie.channels.shared-session." + account)
  }

  static func prepare(admin: URL, api: URL) async {
    guard admin.scheme == "https", api.scheme == "https", let host = api.host,
      let site = admin.host else { return }
    let account = host + (api.port.map { ":\($0)" } ?? "")
    let marker = "nessie.channels.shared-session." + account
    guard !UserDefaults.standard.bool(forKey: marker) else { return }
    var result: CFTypeRef?
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "works.nessie.native-session", kSecAttrAccount as String: account,
      kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { UserDefaults.standard.set(true, forKey: marker); return }
    guard status == errSecSuccess, let bytes = result as? Data,
      let credential = String(data: bytes, encoding: .utf8) else { return }
    let store = WKWebsiteDataStore.default()
    let records = await store.dataRecords(ofTypes: [WKWebsiteDataTypeLocalStorage])
    let hasWebHistory = records.contains {
      let domain = $0.displayName.lowercased()
      return site == domain || site.hasSuffix("." + domain)
    }
    if await transfer(credential, api: api, hasWebHistory: hasWebHistory, cookies: store.httpCookieStore) {
      UserDefaults.standard.set(true, forKey: marker)
      // The active WebKit account wins when both previews had a sign-in. The old
      // Keychain item is left alone and can never be used by this shell again.
    }
  }

  static func transfer(_ credential: String, api: URL, hasWebHistory: Bool,
    cookies: WKHTTPCookieStore) async -> Bool {
    let existing = await cookies.allCookies()
    let hasAccount = existing.contains { cookie in
      let domain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
      return (api.host == domain || api.host?.hasSuffix("." + domain) == true) && cookie.isHTTPOnly
        && (cookie.name == "nessie_refresh" || cookie.name.hasPrefix("nessie_refresh_"))
    }
    if hasWebHistory || hasAccount { return true }
    guard api.scheme == "https", !credential.isEmpty,
      credential.utf8.allSatisfy({ (0x21...0x7e).contains($0) && ![34, 44, 59, 92].contains($0) }),
      let cookie = HTTPCookie.cookies(withResponseHeaderFields: [
        "Set-Cookie": "nessie_refresh=" + credential + "; Path=/api/auth; Max-Age=86400; Secure; HttpOnly; SameSite=Lax"
      ], for: api).first, cookie.isHTTPOnly, cookie.isSecure, cookie.domain == api.host else { return false }
    await cookies.setCookie(cookie)
    return await cookies.allCookies().contains { $0.name == cookie.name && $0.domain == cookie.domain
      && $0.path == cookie.path && $0.value == credential && $0.isHTTPOnly && $0.isSecure }
  }
}

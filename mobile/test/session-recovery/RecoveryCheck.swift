import Foundation
import WebKit

@main struct RecoveryCheck {
  @MainActor static func main() async {
    let api = URL(string: "https://" + UUID().uuidString.lowercased() + ".invalid")!
    let cookies = WKWebsiteDataStore.default().httpCookieStore
    let existing = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie":
      "nessie_refresh_0123456789abcdef=web; Path=/api/auth; Secure; HttpOnly"], for: api).first!
    await cookies.setCookie(existing)
    _ = await NativeSessionUpgrade.transfer("old-preview", api: api, hasWebHistory: false, cookies: cookies)
    let both = await cookies.allCookies().filter { $0.domain == api.host }
    precondition(both.count == 1 && both[0].value == "web")
    await cookies.deleteCookie(existing)
    _ = await NativeSessionUpgrade.transfer("old-preview", api: api, hasWebHistory: true, cookies: cookies)
    let signedOut = await cookies.allCookies().filter { $0.domain == api.host }
    precondition(signedOut.isEmpty)
    let migrated = await NativeSessionUpgrade.transfer("old-preview", api: api, hasWebHistory: false, cookies: cookies)
    let result = await cookies.allCookies().filter { $0.domain == api.host }
    precondition(migrated && result.count == 1 && result[0].path == "/api/auth" && result[0].isHTTPOnly
      && result[0].isSecure && result[0].domain == api.host && result[0].value == "old-preview")
    for cookie in result { await cookies.deleteCookie(cookie) }
    print("Passed existing web account, web sign-out history and native-only upgrade.")
  }
}

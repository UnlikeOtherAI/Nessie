import Foundation
import WebKit

final class FixtureStore: NativeRefreshStore {
  private var value: String?
  func read() -> String? { value }
  func write(_ value: String) { self.value = value }
  func delete() { value = nil }
}

@main struct RecoveryCheck {
  @MainActor static func main() async throws {
    let endpoint = URL(string: "http://127.0.0.1:" + CommandLine.arguments[1])!
    let callback = URL(string: "nessie://auth/callback")!
    let storage = FixtureStore()
    storage.write("synthetic-first")
    let session = NativeSession(endpoint: endpoint, callback: callback, refreshStore: storage)!

    await session.restore()
    guard case .unavailable = session.phase, storage.read() == "synthetic-rotated" else {
      fatalError("rotation lost on 503")
    }
    await session.restore()
    guard case .unavailable = session.phase, storage.read() == "synthetic-rotated" else {
      fatalError("credential lost on transient 403")
    }
    await session.restore()
    guard session.phase == .signedIn, session.identity?.userID == "fixture-user",
      storage.read() == "synthetic-next" else { fatalError("retry failed") }

    _ = try? await session.renew()
    guard session.phase == .signedOut, storage.read() == nil, session.identity == nil else {
      fatalError("a rejected session must go directly to sign-in and forget its identity")
    }

    // An isolated API hostname lets this test use WebKit's real cookie store.
    let api = URL(string: "https://" + UUID().uuidString.lowercased() + ".invalid")!
    let web = WKWebsiteDataStore.default().httpCookieStore
    let cookie = HTTPCookie.cookies(withResponseHeaderFields: [
      "Set-Cookie": "nessie_refresh_0123456789abcdef=test; Path=/api/auth; Secure; HttpOnly"
    ], for: api).first!
    await web.setCookie(cookie)
    let upgrade = NativeSession(endpoint: api, callback: callback, refreshStore: storage)!
    await upgrade.restore()
    await web.deleteCookie(cookie)
    guard upgrade.phase == .webLogin, upgrade.identity == nil, storage.read() == nil else {
      fatalError("web sign-in must use the account selector without copying a credential")
    }
    print("Passed rotation on 503, transient 403, successful retry, definitive refusal and web session recovery.")
  }
}

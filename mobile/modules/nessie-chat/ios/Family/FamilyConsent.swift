import AuthenticationServices
import SwiftUI

/// Connecting a Google or Microsoft account through the system browser, which comes back to this
/// app. Only the answer carrying the state this app started with is accepted.
@MainActor enum FamilyConsent {
  static let providers = ["google", "microsoft"]

  /// The providers this installation offers.
  static func offered(_ api: ChatAPI) async throws -> [String] {
    try await api.get("/api/v1/comms/providers")["providers"].items
      .filter { $0["available"].yes && providers.contains($0["provider"].text) }
      .map { $0["provider"].text }
  }

  /// True once connected, false when the person closed the browser. A refusal or a wrong answer
  /// throws.
  static func connect(
    _ api: ChatAPI, browser: WebAuthenticationSession, provider: String, connectionID: String?,
    calendarOnly: Bool
  ) async throws -> Bool {
    guard providers.contains(provider) else { throw URLError(.badURL) }
    let state = UUID().uuidString.lowercased()
    let schemes = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])?
      .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] } ?? []
    let family = schemes.contains("nessie-family")
    let scheme = family ? "nessie-family" : "nessie"
    var body: [String: Any] = [
      "nativeReturn": ["app": family ? "family" : "nessie", "transport": "session", "state": state]
    ]
    if calendarOnly { body["capabilities"] = ["calendar.read"] }
    if let connectionID { body["connectionId"] = connectionID }
    let result = try await api.get("/api/v1/comms/connections/" + provider + "/start", "POST", body)
    guard api.isActive, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https" else {
      throw URLError(.badURL)
    }
    let callback: URL
    do {
      callback = try await browser.authenticate(using: url, callbackURLScheme: scheme)
    } catch {
      let failure = error as NSError
      if failure.domain == ASWebAuthenticationSessionError.errorDomain
        && failure.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
        return false
      }
      throw error
    }
    let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
    let value = { (name: String) in items.filter { $0.name == name }.map(\.value) }
    guard api.isActive, callback.scheme == scheme, callback.host == "consent", callback.path == "/callback",
      callback.fragment == nil, value("state") == [state], value("connected") == [provider], value("error").isEmpty
    else { throw URLError(.userAuthenticationRequired) }
    return true
  }
}

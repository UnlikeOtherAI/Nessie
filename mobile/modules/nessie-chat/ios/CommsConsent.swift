import AuthenticationServices
import SwiftUI

/// A person's consent for one of their own Google or Microsoft accounts, asked in the system's
/// sign-in sheet. The server starts it and names the page; the sheet comes back to the app's own
/// address, and only a return that carries this attempt's state and names the provider counts.
enum CommsConsent {
  /// The app's own address scheme: the family app's when this is the family app.
  static var app: (name: String, scheme: String) {
    let schemes = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])?
      .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] } ?? []
    return schemes.contains("nessie-family") ? ("family", "nessie-family") : ("nessie", "nessie")
  }

  /// `capabilities` narrows what is asked for; without it the server asks for its usual set.
  @MainActor
  static func ask(
    _ api: ChatAPI, browser: WebAuthenticationSession, provider: String, connectionID: String? = nil,
    capabilities: [String]? = nil
  ) async throws {
    guard ["google", "microsoft"].contains(provider) else { throw URLError(.badURL) }
    let state = UUID().uuidString.lowercased()
    let app = Self.app
    var body: [String: Any] = ["nativeReturn": ["app": app.name, "transport": "session", "state": state]]
    if let capabilities { body["capabilities"] = capabilities }
    if let connectionID { body["connectionId"] = connectionID }
    let result = try await api.get("/api/v1/comms/connections/" + provider + "/start", "POST", body)
    guard api.isActive, let url = URL(string: result["authorizeUrl"].text), url.scheme == "https" else {
      throw URLError(.badURL)
    }
    let callback = try await browser.authenticate(using: url, callbackURLScheme: app.scheme)
    let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false)
    guard api.isActive, callback.scheme == app.scheme, callback.host == "consent", callback.path == "/callback",
      callback.fragment == nil, parts?.queryItems?.first(where: { $0.name == "state" })?.value == state,
      parts?.queryItems?.first(where: { $0.name == "connected" })?.value == provider
    else { throw URLError(.userAuthenticationRequired) }
  }

  /// The person closed the sheet: nothing went wrong and nothing is said.
  static func cancelled(_ error: Error) -> Bool {
    (error as NSError).domain == ASWebAuthenticationSessionError.errorDomain
      && (error as NSError).code == ASWebAuthenticationSessionError.canceledLogin.rawValue
  }
}

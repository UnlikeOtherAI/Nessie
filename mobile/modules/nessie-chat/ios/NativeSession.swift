import AuthenticationServices
import CryptoKit
import Foundation
import OSLog
import Security
import UIKit
import WebKit

/// The app's own sign-in. A native screen never borrows the web page's credential:
/// it signs in through the system sheet, keeps the refresh credential in the Keychain
/// and renews its access token itself. The access token lives only in memory.
@MainActor
final class NativeSession: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
  enum Phase: Equatable {
    case restoring, signedOut, signingIn, signedIn, webLogin, chooseAccount
    case unavailable(String)
  }

  struct Identity: Equatable {
    let userID: String
    let organizationID: String
    let teamID: String
  }

  private let log = Logger(subsystem: "works.nessie.channels", category: "session")
  @Published private(set) var phase: Phase = .restoring {
    didSet {
      // Record only the route taken. Credentials, server messages and account details stay private.
      switch phase {
      case .restoring: log.info("Restoring native session")
      case .signedIn: log.info("Native session restored")
      case .signedOut: log.info("Opening system sign-in")
      case .signingIn: log.info("Starting native authorization")
      case .webLogin, .chooseAccount: log.info("Opening regular login")
      case .unavailable: log.info("Retrying session recovery")
      }
    }
  }
  @Published private(set) var identity: Identity?
  let endpoint: URL
  private let callback: URL
  private var accessToken = ""
  private var renewal: Task<String, Error>?
  private var endingSession = false
  private var signIn: ASWebAuthenticationSession?
  private let keychain: any NativeRefreshStore
  private let session: URLSession

  init?(endpoint: URL, callback: URL, refreshStore: (any NativeRefreshStore)? = nil) {
    guard let scheme = callback.scheme, !scheme.isEmpty, callback.host == "auth", callback.path == "/callback",
      let host = endpoint.host
    else { return nil }
    self.endpoint = endpoint
    self.callback = callback
    keychain = refreshStore ?? NativeSessionKeychain(account: host + (endpoint.port.map { ":\($0)" } ?? ""))
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieAcceptPolicy = .never
    config.urlCache = nil
    session = URLSession(configuration: config, delegate: ChatRedirects(), delegateQueue: nil)
    super.init()
  }

  /// Resume the sign-in this device already holds, if any.
  func restore() async {
    do {
      guard try keychain.read() != nil else {
        await routeToSignIn()
        return
      }
      _ = try await renew()
    } catch {
      // Offline or the API is away: keep the stored sign-in and offer a retry.
      switch phase {
      case .restoring, .signedIn: phase = .unavailable(error.localizedDescription)
      default: break
      }
    }
  }

  var needsRestoreRetry: Bool {
    if case .unavailable = phase { return true }
    return false
  }

  private func routeToSignIn() async {
    // The web account selector owns its slots and sign-out markers. Let it
    // restore its own session without copying a rotating credential.
    let cookies = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
    let hasWebSession = cookies.contains { cookie in
      cookie.domain.lowercased() == endpoint.host?.lowercased() && cookie.isHTTPOnly
        && cookie.path == "/api/auth" && (cookie.expiresDate ?? .distantFuture) > Date()
        && (cookie.name == "nessie_refresh"
          || cookie.name.range(of: #"^nessie_refresh_[0-9a-f]{16}$"#, options: .regularExpression) != nil)
    }
    phase = hasWebSession ? .webLogin : .signedOut
  }

  /// The current access token, renewed first when it is about to expire.
  func token() async throws -> String {
    if !accessToken.isEmpty, let expiry = Self.expiry(of: accessToken), expiry.timeIntervalSinceNow > 60 {
      return accessToken
    }
    return try await renew()
  }

  /// A signed-in write the app makes for itself, renewing the token once if it is refused.
  func send(_ path: String, method: String, body: [String: Any]) async throws {
    guard let url = URL(string: path, relativeTo: endpoint)?.absoluteURL else { throw URLError(.badURL) }
    for attempt in 0..<2 {
      let bearer = attempt == 0 ? try await token() : try await renew()
      var request = URLRequest(url: url)
      request.httpMethod = method
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
      request.setValue(endpoint.absoluteString, forHTTPHeaderField: "Origin")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
      let (data, response) = try await session.data(for: request)
      if (response as? HTTPURLResponse)?.statusCode == 401 && attempt == 0 { continue }
      try Self.check(data, response)
      return
    }
  }

  /// The access token as it is now, for a request that renews on its own 401.
  var currentToken: String { accessToken }

  /// Move this sign-in to another UOA team. UOA re-issues the session for that team.
  /// Answers why it could not; the current team stays signed in either way.
  func switchTeam(organizationID: String, teamID: String) async -> String? {
    do {
      let bearer = try await token()
      guard let refresh = try keychain.read() else { throw NativeSessionError.signedOut }
      var request = try post("/api/auth/uoa/team", body: ["organizationId": organizationID, "teamId": teamID])
      request.setValue("nessie_refresh=" + refresh, forHTTPHeaderField: "Cookie")
      request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
      let (data, response) = try await session.data(for: request)
      guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      try storeRotation(response)
      try Self.check(data, response)
      _ = try accept(data)
      return nil
    } catch {
      return error.localizedDescription
    }
  }

  /// Exchange the stored refresh credential for a new access token. Concurrent callers share one request.
  @discardableResult
  func renew() async throws -> String {
    guard !endingSession else { throw NativeSessionError.signedOut }
    switch phase {
    case .signedOut, .signingIn, .webLogin, .chooseAccount: throw NativeSessionError.signedOut
    default: break
    }
    if let renewal { return try await renewal.value }
    let task = Task { @MainActor () throws -> String in
      guard let refresh = try keychain.read() else {
        clearLocalSession()
        await routeToSignIn()
        throw NativeSessionError.signedOut
      }
      var request = try post("/api/auth/refresh", body: [:])
      request.setValue("nessie_refresh=" + refresh, forHTTPHeaderField: "Cookie")
      let (data, response) = try await session.data(for: request)
      guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      let code = (try? JSONDecoder().decode(ChatValue.self, from: data))?["error"]["code"].text
      if (response.statusCode == 401 && ["REFRESH_INVALID", "NO_REFRESH_TOKEN", "REFRESH_REAUTH_REQUIRED", "USER_NOT_FOUND"].contains(code ?? ""))
        || (response.statusCode == 403 && ["INTERACTION_REQUIRED", "SSO_TEAM_REAUTH_REQUIRED"].contains(code ?? "")) {
        clearLocalSession()
        await routeToSignIn()
        throw NativeSessionError.signedOut
      }
      // The API can rotate the credential before a later team lookup returns
      // 503. Save the successor even when there is no access token to accept.
      try storeRotation(response)
      guard (200..<300).contains(response.statusCode) else {
        // A signed-in home keeps showing what it has; only a launch waits on this answer.
        if phase != .signedIn { phase = .unavailable(Self.message(data, response)) }
        throw NativeSessionError.unavailable
      }
      return try accept(data)
    }
    renewal = task
    defer { renewal = nil }
    return try await task.value
  }

  /// Sign in through UnlikeOtherAI in the system sheet. It reuses the browser's existing sign-in when it has one.
  func signInInteractively() async {
    guard phase == .signedOut else { return }
    phase = .signingIn
    do {
      let verifier = Self.random(48)
      let state = Self.random(24)
      let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
      var components = URLComponents(
        url: endpoint.appendingPathComponent("api/auth/providers/uoa/authorize"), resolvingAgainstBaseURL: false)
      components?.queryItems = [
        .init(name: "codeChallenge", value: challenge),
        .init(name: "redirectUri", value: callback.absoluteString),
        .init(name: "state", value: state),
      ]
      guard let authorizeRequest = components?.url else { throw URLError(.badURL) }
      var request = URLRequest(url: authorizeRequest)
      request.setValue(SessionClient.value, forHTTPHeaderField: SessionClient.header)
      let (data, response) = try await session.data(for: request)
      try Self.check(data, response)
      let decoded = try JSONDecoder().decode(ChatValue.self, from: data)
      guard let authorize = URL(string: decoded["data"]["authorizeUrl"].text), authorize.scheme == "https"
        || (authorize.scheme == "http" && endpoint.scheme == "http")
      else { throw URLError(.badURL) }
      let returned = try await present(authorize)
      let query = URLComponents(url: returned, resolvingAgainstBaseURL: false)?.queryItems ?? []
      guard query.first(where: { $0.name == "state" })?.value == state,
        let code = query.first(where: { $0.name == "code" })?.value, !code.isEmpty
      else { throw NativeSessionError.cancelled }
      let exchange = try post("/api/auth/session", body: [
        "providerId": "uoa", "code": code, "codeVerifier": verifier, "redirectUri": callback.absoluteString,
      ])
      let (body, answer) = try await session.data(for: exchange)
      try Self.check(body, answer)
      guard let answer = answer as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      try storeRotation(answer)
      _ = try accept(body)
    } catch {
      signIn = nil
      phase = .webLogin
    }
  }

  /// End this device's session on the server, then forget it here. Signing out works offline too.
  func signOut() async {
    guard !endingSession else { return }
    endingSession = true
    defer { endingSession = false }
    if let renewal { _ = await renewal.result }
    if let refresh = try? keychain.read(), let url = URL(string: "/api/auth/session", relativeTo: endpoint) {
      var request = URLRequest(url: url)
      request.httpMethod = "DELETE"
      request.setValue(SessionClient.value, forHTTPHeaderField: SessionClient.header)
      request.setValue("nessie_refresh=" + refresh, forHTTPHeaderField: "Cookie")
      _ = try? await session.data(for: request)
    }
    clearLocalSession()
    phase = .chooseAccount
  }

  /// Forget this device's sign-in without telling the server, as after a refused renewal.
  private func clearLocalSession() {
    keychain.delete()
    accessToken = ""
    identity = nil
  }

  nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    MainActor.assumeIsolated {
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        .flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
    }
  }

  private func present(_ url: URL) async throws -> URL {
    guard let scheme = callback.scheme else { throw URLError(.badURL) }
    return try await withCheckedThrowingContinuation { continuation in
      let sheet = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { returned, error in
        if let returned { continuation.resume(returning: returned) }
        else { continuation.resume(throwing: error ?? NativeSessionError.cancelled) }
      }
      sheet.presentationContextProvider = self
      sheet.prefersEphemeralWebBrowserSession = false
      signIn = sheet
      if !sheet.start() { continuation.resume(throwing: NativeSessionError.cancelled) }
    }
  }

  private func post(_ path: String, body: [String: String]) throws -> URLRequest {
    guard let url = URL(string: path, relativeTo: endpoint)?.absoluteURL else { throw URLError(.badURL) }
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(SessionClient.value, forHTTPHeaderField: SessionClient.header)
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    return request
  }

  /// Keep the rotated refresh credential and the new access token from a session answer.
  private func storeRotation(_ response: HTTPURLResponse) throws {
    let fields = response.allHeaderFields.reduce(into: [String: String]()) { result, field in
      if let key = field.key as? String, let value = field.value as? String { result[key] = value }
    }
    if let refresh = HTTPCookie.cookies(withResponseHeaderFields: fields, for: response.url ?? endpoint)
      .first(where: { $0.name == "nessie_refresh" })?.value, !refresh.isEmpty {
      try keychain.write(refresh)
    }
  }

  private func accept(_ data: Data) throws -> String {
    let payload = try JSONDecoder().decode(ChatValue.self, from: data)["data"]
    let token = payload["token"].text
    let context = payload["me"]["context"]
    let user = payload["me"]["user"]["id"].text
    guard !token.isEmpty, !user.isEmpty, try keychain.read() != nil else { throw URLError(.userAuthenticationRequired) }
    accessToken = token
    let next = Identity(userID: user, organizationID: context["organizationId"].text, teamID: context["teamId"].text)
    if identity != next { identity = next }
    phase = .signedIn
    signIn = nil
    return token
  }

  private static func check(_ data: Data, _ response: URLResponse) throws {
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    guard (200..<300).contains(response.statusCode) else { throw ChatFailure(message: message(data, response)) }
  }

  private static func message(_ data: Data, _ response: HTTPURLResponse) -> String {
    let detail = (try? JSONDecoder().decode(ChatValue.self, from: data))?["error"]["message"].text ?? ""
    return detail.isEmpty ? HTTPURLResponse.localizedString(forStatusCode: response.statusCode) : detail
  }

  private static func random(_ count: Int) -> String {
    var bytes = [UInt8](repeating: 0, count: count)
    _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    return Data(bytes).base64URL
  }

  static func expiry(of token: String) -> Date? {
    let parts = token.split(separator: ".")
    guard parts.count == 3 else { return nil }
    var base = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    base += String(repeating: "=", count: (4 - base.count % 4) % 4)
    guard let data = Data(base64Encoded: base),
      let exp = (try? JSONDecoder().decode(ChatValue.self, from: data))?["exp"], case .number(let seconds) = exp
    else { return nil }
    return Date(timeIntervalSince1970: seconds)
  }
}

enum NativeSessionError: Error { case signedOut, cancelled, unavailable }

enum SessionClient {
  static let header = "x-nessie-session-client"
  static let value = "native-ios"
}

protocol NativeRefreshStore {
  func read() throws -> String?
  func write(_ value: String) throws
  func delete()
}

/// One refresh credential per API host, readable only on this device after its first unlock.
struct NativeSessionKeychain: NativeRefreshStore {
  let account: String
  private var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "works.nessie.native-session",
     kSecAttrAccount as String: account]
  }

  func read() throws -> String? {
    var item: CFTypeRef?
    var lookup = query
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    let status = SecItemCopyMatching(lookup as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = item as? Data else {
      throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
    return String(data: data, encoding: .utf8)
  }

  func write(_ value: String) throws {
    let data = Data(value.utf8)
    let update = [kSecValueData as String: data]
    var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
    if status == errSecItemNotFound {
      var item = query
      item[kSecValueData as String] = data
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      status = SecItemAdd(item as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
  }

  func delete() { _ = SecItemDelete(query as CFDictionary) }
}

extension Data {
  var base64URL: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}

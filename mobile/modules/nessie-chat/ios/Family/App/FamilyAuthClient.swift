import CryptoKit
import Foundation

/// What a sign-in or a renewal returns: the access token, who it is for, and the next renewal
/// credential. The server rotates that credential on every use, so the newest one is the only
/// one that still works.
struct FamilyGrant {
  let token: String
  let account: ChatValue
  /// Nil when the answer carried none; the stored one stays.
  let credential: String?

  /// When the access token stops working, read from the token itself.
  var expiry: Date? {
    let parts = token.split(separator: ".")
    guard parts.count == 3 else { return nil }
    var payload = String(parts[1]).replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
    guard let bytes = Data(base64Encoded: payload),
      let claims = try? JSONDecoder().decode(ChatValue.self, from: bytes),
      case .number(let seconds) = claims["exp"]
    else { return nil }
    return Date(timeIntervalSince1970: seconds)
  }
}

enum FamilyAuthFailure: Error, Equatable {
  /// The stored sign-in is over; the person signs in again.
  case signedOut
  /// The server said no, with its own code (`SERVICE_ACCESS_DENIED`, `UOA_IDENTITY_CONFLICT`…).
  case refused(String)
  /// Asked to wait this many seconds before asking again.
  case busy(Int)
  /// No answer, or one that says to try again.
  case unreachable
  /// The person closed the sign-in sheet.
  case cancelled
  /// The provider wants the person there before it moves the sign-in into this family.
  case wantsFamily(String)
}

/// One sign-in attempt: the secret this app keeps and the two values the sign-in page carries.
struct FamilySignInAttempt {
  let verifier = FamilyAuthClient.random()
  let state = FamilyAuthClient.random()
  /// The provider the page belongs to (`providerId` of `GET /api/auth/providers`).
  var provider = ""

  /// The S256 challenge of `verifier`, as the provider checks it.
  var challenge: String {
    Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}

/// Nessie's sign-in routes, called by the app itself (`api/src/routes/auth-login.ts`). The app
/// holds the renewal credential the browser would keep in a cookie, and sends it the same way.
struct FamilyAuthClient {
  static let redirect = "nessie-family://auth/callback"
  static let scheme = "nessie-family"
  private static let cookie = "nessie_refresh"

  let endpoint: URL
  private let session: URLSession

  init(endpoint: URL) {
    self.endpoint = endpoint
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    configuration.timeoutIntervalForRequest = 30
    session = URLSession(configuration: configuration)
  }

  /// 32 random bytes as 64 lowercase hex characters.
  static func random() -> String {
    var generator = SystemRandomNumberGenerator()
    return (0..<32).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &generator)) }
      .joined()
  }

  /// The page the person signs in on. `team` asks the provider for one family in particular.
  func signInPage(_ attempt: inout FamilySignInAttempt, team: String? = nil) async throws -> URL {
    let providers = try await send("/api/auth/providers").items
    let provider = providers.first { $0["type"].text == "uoa" && $0["enabled"].yes }?["providerId"].text ?? ""
    guard !provider.isEmpty else { throw FamilyAuthFailure.refused("PROVIDER_NOT_FOUND") }
    attempt.provider = provider
    var query = URLComponents()
    query.queryItems = [
      URLQueryItem(name: "codeChallenge", value: attempt.challenge),
      URLQueryItem(name: "redirectUri", value: Self.redirect),
      URLQueryItem(name: "state", value: attempt.state)
    ] + (team.map { [URLQueryItem(name: "teamHint", value: $0)] } ?? [])
    let path = "/api/auth/providers/" + ClientsLink.segment(provider) + "/authorize?"
      + (query.percentEncodedQuery ?? "")
    guard let page = URL(string: try await send(path)["authorizeUrl"].text), page.scheme == "https"
      || page.host == endpoint.host
    else { throw FamilyAuthFailure.unreachable }
    return page
  }

  /// The code and state the sign-in page handed back. A state this attempt did not make is
  /// someone else's answer and is refused.
  static func code(from callback: URL, attempt: FamilySignInAttempt) throws -> String {
    let fields = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
    func value(_ name: String) -> String { fields.first { $0.name == name }?.value ?? "" }
    guard value("state") == attempt.state else { throw FamilyAuthFailure.refused("STATE_MISMATCH") }
    if value("error") == "access_denied" { throw FamilyAuthFailure.cancelled }
    guard value("error").isEmpty, !value("code").isEmpty else {
      throw FamilyAuthFailure.refused(value("error").isEmpty ? "NO_CODE" : value("error"))
    }
    return value("code")
  }

  func exchange(code: String, attempt: FamilySignInAttempt) async throws -> FamilyGrant {
    try await grant("/api/auth/session", [
      "providerId": attempt.provider, "code": code, "codeVerifier": attempt.verifier,
      "redirectUri": Self.redirect
    ])
  }

  func renew(credential: String) async throws -> FamilyGrant {
    do {
      return try await grant("/api/auth/refresh", [:], credential: credential)
    } catch FamilyAuthFailure.refused(let code) {
      // A spent, revoked or expired credential never works again, and the provider may want the
      // person there (`api/src/routes/auth-refresh.ts`). Any other no is asked again later.
      let over = ["REFRESH_INVALID", "REFRESH_REAUTH_REQUIRED", "NO_REFRESH_TOKEN", "USER_NOT_FOUND",
        "INTERACTION_REQUIRED", "UNAUTHORIZED"]
      throw over.contains(code) ? FamilyAuthFailure.signedOut : FamilyAuthFailure.unreachable
    }
  }

  /// Moves the sign-in to another of the person's families.
  func choose(organization: String, team: String, token: String, credential: String) async throws -> FamilyGrant {
    try await grant(
      "/api/auth/uoa/team", ["organizationId": organization, "teamId": team], token: token, credential: credential)
  }

  /// Makes the person a family of their own. `key` is the same for every retry of one attempt.
  func createFamily(name: String, key: String, token: String) async throws -> (organization: String, team: String) {
    let made = try await send(
      "/api/v1/identity/teams/organizations", method: "POST",
      body: ["name": name, "idempotencyKey": key, "interface": "family"], token: token)
    return (made["externalOrgId"].text, made["externalTeamId"].text)
  }

  func signOut(token: String, credential: String?) async {
    _ = try? await send("/api/auth/session", method: "DELETE", token: token, credential: credential)
  }

  private func grant(
    _ path: String, _ body: [String: Any], token: String? = nil, credential: String? = nil
  ) async throws -> FamilyGrant {
    let (data, response) = try await exchange(path, method: "POST", body: body, token: token, credential: credential)
    guard !data["token"].text.isEmpty else { throw FamilyAuthFailure.unreachable }
    return FamilyGrant(token: data["token"].text, account: data["me"], credential: Self.credential(in: response))
  }

  private func send(
    _ path: String, method: String = "GET", body: [String: Any]? = nil, token: String? = nil,
    credential: String? = nil
  ) async throws -> ChatValue {
    try await exchange(path, method: method, body: body, token: token, credential: credential).0
  }

  /// The renewal credential a response set, when it set one.
  private static func credential(in response: HTTPURLResponse) -> String? {
    guard let header = response.value(forHTTPHeaderField: "Set-Cookie"),
      let match = header.range(of: "(^|[,; ])" + cookie + "=[A-Za-z0-9_-]{16,}", options: .regularExpression)
    else { return nil }
    return header[match].split(separator: "=", maxSplits: 1).last.map(String.init)
  }

  private func exchange(
    _ path: String, method: String, body: [String: Any]?, token: String?, credential: String?
  ) async throws -> (ChatValue, HTTPURLResponse) {
    guard let url = URL(string: path, relativeTo: endpoint)?.absoluteURL, url.host == endpoint.host
    else { throw FamilyAuthFailure.unreachable }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.setValue("native-ios", forHTTPHeaderField: "x-nessie-session-client")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
    if let credential { request.setValue(Self.cookie + "=" + credential, forHTTPHeaderField: "Cookie") }
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let data: Data
    let answer: URLResponse
    do {
      (data, answer) = try await session.data(for: request)
    } catch {
      if Task.isCancelled { throw CancellationError() }
      throw FamilyAuthFailure.unreachable
    }
    guard let response = answer as? HTTPURLResponse else { throw FamilyAuthFailure.unreachable }
    let payload = (try? JSONDecoder().decode(ChatValue.self, from: data)) ?? .null
    switch response.statusCode {
    case 200..<300:
      return (payload["data"], response)
    case 429:
      throw FamilyAuthFailure.busy(Int(response.value(forHTTPHeaderField: "Retry-After") ?? "") ?? 30)
    case 401, 403, 404, 409, 400, 422:
      let code = payload["error"]["code"].text
      throw FamilyAuthFailure.refused(code.isEmpty ? (response.statusCode == 401 ? "UNAUTHORIZED" : "REFUSED") : code)
    default:
      throw FamilyAuthFailure.unreachable
    }
  }
}

import Foundation

struct SessionOrigins: Equatable, Sendable {
  let api: URL
  let admin: String

  /// A credential is sent only over HTTPS, or to this machine while developing.
  init(api: String, admin: String) throws {
    guard let api = Self.origin(api), Self.origin(admin) != nil else {
      throw SessionFailure(code: "INVALID_ORIGIN")
    }
    self.api = api
    self.admin = admin.hasSuffix("/") ? String(admin.dropLast()) : admin
  }

  private static func origin(_ text: String) -> URL? {
    guard let parts = URLComponents(string: text), let host = parts.host, !host.isEmpty,
      parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
      parts.path.isEmpty || parts.path == "/",
      parts.scheme == "https" || (parts.scheme == "http" && ["localhost", "127.0.0.1"].contains(host))
    else { return nil }
    return parts.url
  }

  /// Names the origin in the credential store.
  var key: String {
    (api.scheme ?? "") + "://" + (api.host ?? "").lowercased() + (api.port.map { ":\($0)" } ?? "")
  }
}

/// One call to the authentication API. The transport adds nothing to it.
struct SessionCall: Sendable {
  let method: String
  let path: String
  let body: Data?
  let bearer: String?

  init(method: String = "POST", path: String, fields: [String: Any]? = nil, bearer: String? = nil) throws {
    self.method = method
    self.path = path
    self.bearer = bearer
    body = try fields.map { try JSONSerialization.data(withJSONObject: $0) }
  }

  func request(to origins: SessionOrigins, slot: AccountSlot?, cookies: [AccountSlot: String]) throws -> URLRequest {
    guard let url = URL(string: path, relativeTo: origins.api)?.absoluteURL else {
      throw SessionFailure(code: "INVALID_ORIGIN")
    }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.httpShouldHandleCookies = false
    request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue(origins.admin, forHTTPHeaderField: "Origin")
    request.setValue("native-ios", forHTTPHeaderField: "x-nessie-session-client")
    if let body {
      request.httpBody = body
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
    if let name = slot?.name { request.setValue(name, forHTTPHeaderField: "x-nessie-account-slot") }
    if !cookies.isEmpty {
      let header = cookies.map { $0.key.cookie + "=" + $0.value }.sorted().joined(separator: "; ")
      request.setValue(header, forHTTPHeaderField: "Cookie")
    }
    return request
  }
}

/// What the server did to one refresh cookie.
enum CredentialChange: Equatable, Sendable {
  case replaced(String)
  case cleared
}

enum SetCookie {
  /// Foundation joins repeated `Set-Cookie` headers with a comma, which also appears inside
  /// `Expires`. A new cookie starts only where a comma is followed by `name=`.
  static func split(_ header: String) -> [String] {
    var cookies: [String] = []
    for piece in header.split(separator: ",", omittingEmptySubsequences: false) {
      let head = piece.prefix { $0 != ";" }
      let name = head.prefix { $0 != "=" }.drop { $0 == " " }
      let starts = head.contains("=") && !name.isEmpty && name.utf8.allSatisfy(isToken)
      if starts || cookies.isEmpty { cookies.append(String(piece)) } else {
        cookies[cookies.count - 1] += "," + String(piece)
      }
    }
    return cookies
  }

  /// The last word on this cookie: a rotation can be followed by its own removal.
  static func change(of slot: AccountSlot, in header: String?) -> CredentialChange? {
    guard let header else { return nil }
    var change: CredentialChange?
    for cookie in split(header) {
      let parts = cookie.split(separator: ";").map { $0.trimmingCharacters(in: .whitespaces) }
      guard let pair = parts.first, pair.hasPrefix(slot.cookie + "=") else { continue }
      let value = String(pair.dropFirst(slot.cookie.count + 1))
      let expired = parts.dropFirst().contains {
        let fields = $0.split(separator: "=", maxSplits: 1)
        return fields.count == 2 && fields[0].lowercased() == "max-age" && (Int(fields[1]) ?? 1) <= 0
      }
      if value.isEmpty || expired { change = .cleared } else if value.utf8.allSatisfy(isValue) {
        change = .replaced(value)
      }
    }
    return change
  }

  private static func isToken(_ byte: UInt8) -> Bool {
    (0x21...0x7e).contains(byte) && !Array("()<>@,;:\\\"/[]?={}".utf8).contains(byte)
  }
  private static func isValue(_ byte: UInt8) -> Bool {
    (0x21...0x7e).contains(byte) && !Array("\",;\\".utf8).contains(byte)
  }
}

/// `unsent` never reached the server. After `lost` the server may have acted on the call.
enum TransportFailure: Error, Equatable {
  case unsent
  case lost
}

struct TransportReply: Sendable {
  let status: Int
  let body: Data
  let setCookie: String?
  let retryAfter: String?
}

protocol SessionTransport: Sendable {
  /// Throws only `TransportFailure`.
  func send(_ request: URLRequest) async throws -> TransportReply
}

/// Holds no cookies, no cache and no stored passwords, and follows no redirect.
final class URLSessionTransport: NSObject, SessionTransport, URLSessionTaskDelegate {
  /// Idle time. The server can wait half a minute for the identity provider to start; a repeat of the
  /// same call then receives the same answer, well inside the server's sixty-second replay window.
  private static let idleSeconds: TimeInterval = 25
  private static let unsentCodes: Set<URLError.Code> = [
    .notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .dataNotAllowed,
    .internationalRoamingOff, .callIsActive, .secureConnectionFailed, .serverCertificateUntrusted,
    .serverCertificateHasBadDate, .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid,
    .appTransportSecurityRequiresSecureConnection, .badURL, .unsupportedURL
  ]
  private let session: URLSession

  override init() {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCache = nil
    configuration.urlCredentialStorage = nil
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = Self.idleSeconds
    session = URLSession(configuration: configuration)
  }

  func send(_ request: URLRequest) async throws -> TransportReply {
    let body: Data
    let response: URLResponse
    do {
      (body, response) = try await session.data(for: request, delegate: self)
    } catch let error as URLError where Self.unsentCodes.contains(error.code) {
      throw TransportFailure.unsent
    } catch {
      throw TransportFailure.lost
    }
    guard let http = response as? HTTPURLResponse else { throw TransportFailure.lost }
    return TransportReply(
      status: http.statusCode, body: body, setCookie: http.value(forHTTPHeaderField: "Set-Cookie"),
      retryAfter: http.value(forHTTPHeaderField: "Retry-After"))
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

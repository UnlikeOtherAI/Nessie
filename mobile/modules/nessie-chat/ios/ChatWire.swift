import Foundation

extension ChatValue {
  /// The selected team's /auth/me context. A missing response grants no section links.
  func permitsTeamSection(_ section: String) -> Bool {
    let allowed = self["allowedSections"]
    return self != .null && self["teamInterface"].text != "family"
      && (allowed == .null || allowed.items.contains { $0.text == section })
  }
}

/// Card fields are extensible. Keep their wire representation until each native
/// component decodes the fields it owns, including the presenter's action gate.
enum ChatValue: Hashable, Decodable {
  case object([String: ChatValue])
  case array([ChatValue])
  case string(String)
  case number(Double)
  case flag(Bool)
  case null
  init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() {
      self = .null
    } else if let s = try? c.decode(String.self) {
      self = .string(s)
    } else if let b = try? c.decode(Bool.self) {
      self = .flag(b)
    } else if let n = try? c.decode(Double.self) {
      self = .number(n)
    } else if let a = try? c.decode([Self].self) {
      self = .array(a)
    } else {
      self = .object(try c.decode([String: Self].self))
    }
  }
  subscript(_ key: String) -> Self {
    if case .object(let o) = self { return o[key] ?? .null }
    return .null
  }
  var text: String {
    if case .string(let s) = self { return s }
    return ""
  }
  var items: [Self] {
    if case .array(let a) = self { return a }
    return []
  }
  var count: Int {
    if case .number(let n) = self { return Int(exactly: n.rounded(.towardZero)) ?? 0 }
    return 0
  }
  var yes: Bool { self == .flag(true) }
  var id: String { self["id"].text }

  /// Fast JSON decoding via `JSONSerialization` to avoid `JSONDecoder` throwing multiple
  /// `DecodingError.typeMismatch` errors for every object and array node.
  static func decodeJSON(_ data: Data) -> ChatValue? {
    guard !data.isEmpty,
      let raw = try? JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
    else { return nil }
    return fromFoundation(raw)
  }

  private static func fromFoundation(_ raw: Any) -> ChatValue {
    if raw is NSNull { return .null }
    if let text = raw as? String { return .string(text) }
    if let number = raw as? NSNumber {
      if CFGetTypeID(number) == CFBooleanGetTypeID() {
        return .flag(number.boolValue)
      }
      return .number(number.doubleValue)
    }
    if let array = raw as? [Any] {
      return .array(array.map(fromFoundation))
    }
    if let dict = raw as? [String: Any] {
      var mapped: [String: ChatValue] = Dictionary(minimumCapacity: dict.count)
      for (key, value) in dict {
        mapped[key] = fromFoundation(value)
      }
      return .object(mapped)
    }
    return .null
  }
  var label: String {
    [self["displayName"].text, self["name"].text, self["label"].text, self["title"].text].first {
      !$0.isEmpty
    } ?? ""
  }
  func servesChannel(_ channelID: String) -> Bool {
    self["homeChannelId"].text == channelID || self["channelIds"].items.contains { $0.text == channelID }
  }
  /// The value as a request body takes it.
  var json: Any {
    switch self {
    case .object(let object): return object.mapValues(\.json)
    case .array(let array): return array.map(\.json)
    case .string(let text): return text
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
  /// Rough RAM footprint of this decoded tree, used to bound in-memory read caches.
  var estimatedMemoryBytes: Int {
    switch self {
    case .object(let object):
      return 64 + object.reduce(0) { $0 + 48 + $1.key.utf8.count + $1.value.estimatedMemoryBytes }
    case .array(let array):
      return 48 + array.reduce(0) { $0 + 24 + $1.estimatedMemoryBytes }
    case .string(let text):
      return 32 + text.utf8.count
    case .number, .flag, .null:
      return 24
    }
  }
}

final class ChatRedirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    guard let url = request.url, let old = response.url, url.user == nil, url.password == nil else {
      completionHandler(nil)
      return
    }
    if old.scheme == url.scheme && old.host == url.host && old.port == url.port {
      completionHandler(request)
      return
    }
    // Stored files can redirect to short-lived signed HTTPS storage. The new request carries no session.
    guard task.originalRequest?.httpMethod == "GET", Self.isStoredFile(old.path), url.scheme == "https" else {
      completionHandler(nil)
      return
    }
    completionHandler(URLRequest(url: url))
  }

  /// Attachments, a document version, a note's file and a file in a child's chat that a parent opens.
  private static func isStoredFile(_ path: String) -> Bool {
    let knowledge = path.hasPrefix("/api/v1/knowledge/pages/") || path.hasPrefix("/api/v1/knowledge/attachments/")
    let supervised = "^/api/v1/identity/people/[^/]+/supervision/conversations/[^/]+/attachments/[^/]+$"
    return path.hasPrefix("/api/attachments/") || knowledge && path.hasSuffix("/download")
      || path.range(of: supervised, options: .regularExpression) != nil
  }
}

struct ChatFailure: LocalizedError {
  let message: String
  /// What the server answered, when it did: a refusal carries its status and its machine code.
  var status: Int?
  var code = ""
  var details: ChatValue = .null
  var errorDescription: String? { message }
  /// A 4xx answer is known not to have accepted a request. Transport failures and 5xx leave the outcome unknown.
  var refusedDefinitively: Bool {
    guard let status else { return false }
    return (400..<500).contains(status) && ![408, 429].contains(status)
  }
}

/// A small square picture painted natively: flat colours, and images fitted whole into the middle of their box.
struct AdminDrawing: Decodable, Equatable {
  struct Layer: Decodable, Equatable {
    let x, y, width, height: Double
    let fill, image: String?
  }

  let size: Double
  let layers: [Layer]
}

/// One line of a changed text. `DiffLine` in admin/src/components/shared/line-diff.ts.
struct AdminDiffLine: Decodable, Equatable {
  enum Kind: String, Decodable { case same, removed, added }
  let kind: Kind
  let text: String
}

/// The part of the chosen photo that is kept: 1 to 3 times larger, and 0 to 1 across what is cut off.
struct AdminCrop: Decodable, Equatable {
  let zoom, x, y: Double
}

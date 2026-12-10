import Foundation

/// Card fields are extensible. Keep their wire representation until each native
/// component decodes the fields it owns, including the presenter's action gate.
enum ChatValue: Hashable, Codable {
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
  func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .object(let o): try c.encode(o)
    case .array(let a): try c.encode(a)
    case .string(let s): try c.encode(s)
    case .number(let n): try c.encode(n)
    case .flag(let b): try c.encode(b)
    case .null: try c.encodeNil()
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
  var label: String {
    [self["displayName"].text, self["name"].text, self["label"].text, self["title"].text].first {
      !$0.isEmpty
    } ?? ""
  }
  func servesChannel(_ channelID: String) -> Bool {
    self["homeChannelId"].text == channelID || self["channelIds"].items.contains { $0.text == channelID }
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
    // Attachment downloads can redirect to short-lived signed HTTPS storage.
    guard task.originalRequest?.httpMethod == "GET", old.path.hasPrefix("/api/attachments/"),
      url.scheme == "https"
    else {
      completionHandler(nil)
      return
    }
    completionHandler(URLRequest(url: url))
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

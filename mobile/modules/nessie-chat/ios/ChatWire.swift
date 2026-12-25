import Foundation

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

/// Only screen data crosses the bridge. The mounted route owns its commands.
struct AdminSnapshot: Decodable {
  enum SessionView: String, Decodable { case catalog, detail }

  struct Screen: Decodable {
    let title: String
    let items: [Item]
    let sheet: Sheet?
    let sessionView: SessionView?
  }

  struct Sheet: Decodable {
    let title: String
    let items: [Item]
    let close: Int
  }

  struct Choice: Decodable, Identifiable {
    let id, label: String
    let run: Int
    let danger: Bool?
  }

  struct Diagram: Decodable {
    struct Node: Decodable {
      let id, title, detail, icon, tone: String
      let x, y: Double
      let input, output, selected: Bool
      let ports: [String]
    }
    struct Link: Decodable {
      let id, source, target, label: String
      let port: Int
      let selected: Bool
    }
    let nodes: [Node]
    let links: [Link]
  }

  enum Kind: String, Decodable {
    case row, button, templateUpload, notice, empty, loading, tabs, chips, select, pager, message
    case markdown, mailBody, mailFile, browserSetup, pushUpload, newsImage, signatureImage, smsEvidence, teamAvatar
    case profileAvatar, imagePreview, themeArchive, workflowFile, keyReveal, webhookSecret
    case field, area, secret, toggle, submit, code, time, dateTime, switchRow, clock, workflowCanvas
  }

  struct Item: Decodable, Identifiable {
    let id: String
    let kind: Kind
    let label, detail, meta, tone, selected: String?
    let form, value, error, placeholder, copy, copied: String?
    let portrait, submit, progress: String?
    let project, projectLabel, requiredMessage: String?
    let words: [String: String]?
    let fileId, mime, html: String?
    let required, dateOnly, richText, verbatim: Bool?
    let limit: Int?
    let danger, primary, disabled, avatar, checked, sensitive: Bool?
    let run, page, pageCount, previous, next: Int?
    let choices: [Choice]?
    let diagram: Diagram?
  }

  let path: String
  let revision: Int
  let screen: Screen
}

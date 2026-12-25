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
    case field, area, secret, toggle, submit, code, time, dateTime, switchRow, clock, colour, workflowCanvas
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
    let drawing: AdminDrawing?
    /// A `NessieMarkName`.
    let mark: String?
    let crop: AdminCrop?
    let diff: [AdminDiffLine]?
  }

  let path: String
  let revision: Int
  let screen: Screen
}

/// A small square picture a controller describes and this app paints: flat colours, and images fitted
/// whole into the middle of their box. `AdminDrawing` in admin/src/lib/native-admin-presentation.ts.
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

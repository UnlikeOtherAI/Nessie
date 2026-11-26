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
    if case .number(let n) = self { return Int(n) }
    return 0
  }
  var yes: Bool { self == .flag(true) }
  var id: String { self["id"].text }
  var label: String {
    [self["displayName"].text, self["name"].text, self["label"].text, self["title"].text].first {
      !$0.isEmpty
    } ?? ""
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
  var errorDescription: String? { message }
}

final class ChatAPI: ObservableObject {
  @Published private(set) var sections: ChannelPanel?
  @Published var accounts: [ChatValue] = []
  private var preparation: Task<ChatDirectory, Error>?
  private(set) var preparedDirectory: ChatDirectory?
  private(set) var preparedTranscript: ChatTranscriptPage?
  var readyForPresentation = false
  var isActive: Bool {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    return !token.isEmpty
  }
  var preparationProblem: String?
  let teams: [ChatValue]
  let owner: String
  let path: String
  let userID: String
  let teamID: String
  private let organizationID: String
  private let messageLinkEntry: URL?
  let generation: String
  let endpoint: URL
  let drafts: ChatDrafts
  private let credentialLock = NSLock()
  private var token: String
  private let session: URLSession
  var authorizationFailed: (() -> Void)?
  init?(_ grant: [String: String], _ origin: String, drafts: ChatDrafts?) {
    guard let origin = URL(string: origin), origin.user == nil, origin.password == nil,
      origin.scheme == "https"
        || (origin.scheme == "http"
          && ["127.0.0.1", "localhost", "::1"].contains(origin.host ?? "")),
      let owner = grant["owner"], let path = grant["path"], let user = grant["userId"],
      let team = grant["teamId"], let organization = grant["organizationId"],
      let generation = grant["generation"], !generation.isEmpty,
      let token = grant["token"], !token.isEmpty
    else { return nil }
    self.sections = Self.sectionModel(grant)
    self.teams =
      (try? JSONDecoder().decode([ChatValue].self, from: Data((grant["teams"] ?? "[]").utf8))) ?? []
    self.owner = owner
    self.path = path
    self.userID = user
    self.teamID = team
    let scope = ChatDraftScope(
      endpoint: origin, generation: generation, user: user, organization: organization, team: team)
    self.drafts = drafts.flatMap { $0.scope == scope ? $0 : nil } ?? ChatDrafts(scope: scope)
    self.generation = generation
    self.organizationID = organization
    self.messageLinkEntry = grant["messageLinkEntry"].flatMap(URL.init(string:))
    self.endpoint = origin
    self.token = token
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    self.session = URLSession(configuration: config, delegate: ChatRedirects(), delegateQueue: nil)
  }
  func messageLink(channelID: String, message: ChatValue) -> URL? {
    let threadID = message["threadId"].text
    let root = message["rootMessageId"].text
    guard let entry = messageLinkEntry,
      var target = URLComponents(url: entry, resolvingAgainstBaseURL: false),
      target.scheme == "https" || target.scheme == "http",
      target.host != nil, target.user == nil, target.password == nil, target.path.hasSuffix("/login"),
      !organizationID.isEmpty, !teamID.isEmpty,
      [channelID, threadID, message.id, root.isEmpty ? message.id : root].allSatisfy({ UUID(uuidString: $0) != nil })
    else { return nil }
    let room = "/channels/" + channelID + "/threads/" + threadID
    let route = root.isEmpty ? room : room + "/replies/" + root
    target.queryItems = [
      .init(name: "org", value: organizationID),
      .init(name: "team", value: teamID),
      .init(name: "chat", value: route + "?message=" + message.id),
    ]
    return target.url
  }

  private static func sectionModel(_ grant: [String: String]) -> ChannelPanel? {
    guard let value = grant["sections"], !value.isEmpty else { return nil }
    guard let model = try? JSONDecoder().decode(ChannelPanel.self, from: Data(value.utf8)),
      model.id == grant["path"] else { return nil }
    return model
  }
  func renew(_ grant: [String: String], _ origin: String) {
    guard grant["generation"] == generation, grant["teamId"] == teamID, grant["userId"] == userID,
      grant["organizationId"] == drafts.scope.organization, grant["path"] == path,
      URL(string: origin) == endpoint, let replacement = grant["token"],
      !replacement.isEmpty
    else { return }
    let next = Self.sectionModel(grant)
    if next != sections { sections = next }
    credentialLock.lock()
    defer { credentialLock.unlock() }
    if !token.isEmpty { token = replacement }
  }
  /// A page opened from the native session takes each renewed access token directly.
  func replaceToken(_ replacement: String) {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    if !token.isEmpty && !replacement.isEmpty { token = replacement }
  }
  @MainActor func preparePage() async throws -> ChatDirectory {
    if let preparedDirectory { return preparedDirectory }
    if let preparation { return try await preparation.value }
    let task = Task { () throws -> ChatDirectory in
      let directory = try await ChatDirectory.read(self)
      if let target = directory.transcript(at: path) {
        preparedTranscript = try await ChatTranscriptPage.read(self, thread: target.thread, root: target.root)
      }
      try Task.checkCancellation()
      preparedDirectory = directory
      return directory
    }
    preparation = task
    defer { preparation = nil }
    return try await task.value
  }

  func retire() {
    preparation?.cancel()
    credentialLock.lock()
    token = ""
    credentialLock.unlock()
    session.invalidateAndCancel()
  }
  private func request(_ path: String, _ method: String) throws -> URLRequest {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    guard !token.isEmpty, path.hasPrefix("/api/"),
      let url = URL(string: path, relativeTo: endpoint)?.absoluteURL,
      url.host == endpoint.host, url.scheme == endpoint.scheme, url.port == endpoint.port
    else { throw CancellationError() }
    var request = URLRequest(url: url)
    request.httpMethod = method
    if method != "GET" { request.setValue(endpoint.absoluteString, forHTTPHeaderField: "Origin") }
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    return request
  }
  private func check(_ response: URLResponse, _ data: Data = Data()) throws {
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    if response.statusCode == 401 {
      DispatchQueue.main.async { [weak self] in self?.authorizationFailed?() }
    }
    guard (200..<300).contains(response.statusCode) else {
      let body = try? JSONDecoder().decode(ChatValue.self, from: data)
      let detail = body?["error"]["message"].text
      throw ChatFailure(
        message: detail.flatMap { $0.isEmpty ? nil : $0 }
          ?? HTTPURLResponse.localizedString(forStatusCode: response.statusCode))
    }
  }
  func page(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws
    -> ChatValue
  {
    var req = try request(path, method)
    if let body {
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let (data, response) = try await session.data(for: req)
    try check(response, data)
    guard !data.isEmpty else { return .null }
    return try JSONDecoder().decode(ChatValue.self, from: data)
  }
  @discardableResult
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws
    -> ChatValue
  {
    try await page(path, method, body)["data"]
  }
  func bytes(_ path: String) async throws -> Data {
    let (data, response) = try await session.data(for: request(path, "GET"))
    try check(response)
    return data
  }
  func upload(_ bytes: Data, name: String, mime: String) async throws -> ChatValue {
    let boundary = UUID().uuidString
    let name = name.components(separatedBy: CharacterSet(charactersIn: "\"\\\r\n")).joined(
      separator: "_")
    var req = try request("/api/uploads", "POST")
    req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
    var data = Data(
      "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: \(mime)\r\n\r\n"
        .utf8)
    data.append(bytes)
    data.append(Data("\r\n--\(boundary)--\r\n".utf8))
    let (result, response) = try await session.upload(for: req, from: data)
    try check(response, result)
    return try JSONDecoder().decode(ChatValue.self, from: result)["data"]
  }
  func stream(
    _ thread: String, after: String,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    try await eventStream("/api/threads/\(thread)/stream", after: after, receive: receive)
  }

  func channelEvents(
    after: String, connected: @escaping @MainActor () async -> Void,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    try await eventStream("/api/events/stream", after: after, connected: connected, receive: receive)
  }

  private func eventStream(
    _ path: String, after: String, connected: (@MainActor () async -> Void)? = nil,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    var request = try request(path, "GET")
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    if !after.isEmpty { request.setValue(after, forHTTPHeaderField: "Last-Event-ID") }
    let (stream, response) = try await session.bytes(for: request)
    try check(response)
    try Task.checkCancellation()
    await connected?()
    var name = ""
    var id = ""
    for try await line in stream.lines {
      try Task.checkCancellation()
      if line.hasPrefix("event:") {
        name = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
      }
      if line.hasPrefix("id:") {
        id = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
      }
      // Nessie emits one JSON data line per event.
      if line.hasPrefix("data:"),
        let value = try? JSONDecoder().decode(ChatValue.self, from: Data(line.dropFirst(5).utf8))
      {
        await receive(name, id, value)
        name = ""
        id = ""
      }
    }
  }
}

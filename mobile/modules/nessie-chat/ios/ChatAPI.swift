import Combine
import Foundation

/// The app's own session (modules/nessie-session). A bearer it did not issue belongs to a probe app.
struct ChatSessionSource: Sendable {
  let issued: @Sendable (String) -> Bool
  /// A newer bearer for the same person and team, or nil.
  let renew: @Sendable (String) async -> String?
  @MainActor static var current: ChatSessionSource?
}

final class ChatAPI: ObservableObject {
  let isAdminPage: Bool
  @Published var accounts: [ChatValue] = []
  private var preparation: Task<ChatDirectory, Error>?
  private(set) var preparedDirectory: ChatDirectory?
  var isActive: Bool { credentialLock.withLock { !token.isEmpty } }
  var preparationProblem: String?
  var cachedHome: ChannelsHomeData?
  @Published private(set) var credentialRevision = 0
  private let children = NSHashTable<ChatAPI>.weakObjects()
  let teams: [ChatValue]
  private let teamDirectoryJSON: String
  let owner: String
  @Published private(set) var path: String
  private(set) var intent: String?
  private(set) var highlightMessageID: String?
  private(set) var nativeBrowserClientID: String?
  let userID: String
  let teamID: String
  let organizationID: String
  private let messageLinkEntry: URL?
  let generation: String
  let adminOrigin: URL?
  let teamGoogleReviewURL: URL?
  let endpoint: URL
  let drafts: ChatDrafts
  private let credentialLock = NSLock()
  private var token: String
  private let session: URLSession
  private let usesPooledSession: Bool
  let instanceID = UUID().uuidString
  private let activeFlag = ChatTaskActiveFlag()
  var authorizationFailed: (() -> Void)?

  private static func pageOrigin(_ text: String) -> URL? {
    guard var parts = URLComponents(string: text), let host = parts.host, !host.isEmpty,
      parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
      parts.path.isEmpty || parts.path == "/",
      parts.scheme == "https" || (parts.scheme == "http" && ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host))
    else { return nil }
    parts.path = ""
    return parts.url
  }

  init?(_ grant: [String: String], _ origin: String, drafts: ChatDrafts?,
        configuration config: URLSessionConfiguration? = nil) {
    let app = grant["adminOrigin"].flatMap(Self.pageOrigin)
    guard let origin = Self.pageOrigin(origin), grant["adminOrigin"] == nil || app != nil,
      let owner = grant["owner"], let path = grant["path"], let user = grant["userId"],
      let team = grant["teamId"], let organization = grant["organizationId"],
      let generation = grant["generation"], !generation.isEmpty,
      let token = grant["token"], !token.isEmpty
    else { return nil }
    let cleanPath = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? path
    let isFinance = cleanPath == "/admin/finance" || cleanPath.hasPrefix("/admin/finance/")
    isAdminPage = !isFinance && (
      cleanPath == "/admin" || cleanPath.hasPrefix("/admin/")
        || cleanPath == "/settings" || cleanPath.hasPrefix("/settings/")
    )
    teamDirectoryJSON = grant["teams"] ?? "[]"
    self.teams = ChatValue.decodeJSON(Data(teamDirectoryJSON.utf8))?.items ?? []
    self.owner = owner
    self.path = path
    self.intent = grant["intent"]
    self.highlightMessageID = grant["highlightMessageId"].flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
    nativeBrowserClientID = grant["nativeBrowserClientId"]
    self.userID = user
    self.teamID = team
    let scope = ChatDraftScope(
      endpoint: origin, generation: generation, user: user, organization: organization, team: team)
    self.drafts = drafts.flatMap { $0.scope == scope ? $0 : nil } ?? ChatDrafts(scope: scope)
    self.generation = generation
    self.organizationID = organization
    self.messageLinkEntry = grant["messageLinkEntry"].flatMap(URL.init(string:))
    self.adminOrigin = app
    self.teamGoogleReviewURL = grant["teamGoogleReviewURL"].flatMap(URL.init(string:))
    self.endpoint = origin
    self.token = token
    if let custom = config {
      custom.httpShouldSetCookies = false
      custom.urlCache = nil
      self.session = URLSession(configuration: custom, delegate: ChatRedirects(), delegateQueue: nil)
      self.usesPooledSession = false
    } else {
      self.session = ChatSessionPool.shared.session(for: origin)
      self.usesPooledSession = true
    }
  }
  func messageLink(channelID: String, message: ChatValue) -> URL? {
    let threadID = message["threadId"].text
    let root = message["rootMessageId"].text
    // The configured web address stands in when no page handed over its own sign-in address.
    guard let entry = messageLinkEntry ?? adminOrigin?.appendingPathComponent("login"),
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
      .init(name: "chat", value: route + "?message=" + message.id)
    ]
    return target.url
  }

  func renew(_ grant: [String: String], _ origin: String) {
    guard grant["generation"] == generation, grant["teamId"] == teamID, grant["userId"] == userID,
      grant["organizationId"] == drafts.scope.organization,
      let grantPath = grant["path"],
      grantPath.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first
        == path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first,
      Self.pageOrigin(origin) == endpoint, let replacement = grant["token"],
      !replacement.isEmpty
    else { return }
    if path != grantPath { path = grantPath }
    intent = grant["intent"]
    highlightMessageID = grant["highlightMessageId"].flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
    nativeBrowserClientID = grant["nativeBrowserClientId"]
    replaceToken(replacement)
  }
  func updatePath(_ nextPath: String) {
    guard path != nextPath else { return }
    path = nextPath
    highlightMessageID = nil
  }
  /// All pages admitted by the home follow the same renewal and retirement. One kept does not: its holder ends it.
  func childPage(_ path: String, kept: Bool = false) -> ChatAPI? {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    guard !token.isEmpty else { return nil }
    var grant = ["owner": owner, "path": path, "generation": generation, "userId": userID,
      "teamId": teamID, "organizationId": organizationID, "token": token,
      "messageLinkEntry": messageLinkEntry?.absoluteString ?? "", "teams": teamDirectoryJSON]
    grant["nativeBrowserClientId"] = nativeBrowserClientID
    grant["adminOrigin"] = adminOrigin?.absoluteString
    grant["teamGoogleReviewURL"] = teamGoogleReviewURL?.absoluteString
    guard let page = ChatAPI(grant, endpoint.absoluteString, drafts: drafts) else { return nil }
    page.authorizationFailed = { [weak self] in self?.authorizationFailed?() }
    if !kept { children.add(page) }
    return page
  }

  /// A page opened from the native session takes each renewed access token directly.
  func replaceToken(_ replacement: String) {
    credentialLock.lock()
    let changed = !token.isEmpty && !replacement.isEmpty && token != replacement
    if changed { token = replacement }
    credentialLock.unlock()
    if changed {
      for child in children.allObjects { child.replaceToken(replacement) }
      credentialRevision += 1
    }
  }
  /// Publish the directory as soon as it is ready. Only the admitted transcript reads messages.
  @MainActor func preparePage() async throws -> ChatDirectory {
    if let preparedDirectory { return preparedDirectory }
    if let preparation { return try await preparation.value }
    let task = Task { () throws -> ChatDirectory in
      let directory = try await ChatDirectory.read(self)
      try Task.checkCancellation()
      preparedDirectory = directory
      return directory
    }
    preparation = task
    defer { preparation = nil }
    return try await task.value
  }

  deinit {
    activeFlag.deactivate()
    if !usesPooledSession {
      session.invalidateAndCancel()
    } else {
      let tag = instanceID
      session.getAllTasks { tasks in
        for task in tasks where task.taskDescription == tag { task.cancel() }
      }
    }
  }

  /// Releases transient prepared payloads when backgrounded or under memory pressure.
  func trimMemory() {
    preparedDirectory = nil
    cachedHome = nil
  }

  func retire() {
    preparation?.cancel()
    preparation = nil
    preparedDirectory = nil
    accounts = []
    for page in children.allObjects { page.retire() }
    children.removeAllObjects()
    cachedHome = nil
    authorizationFailed = nil
    activeFlag.deactivate()
    credentialLock.withLock { token = "" }
    let tag = instanceID
    let pooled = usesPooledSession
    session.getAllTasks { tasks in
      for task in tasks where !pooled || task.taskDescription == tag { task.cancel() }
    }
  }
  func request(_ path: String, _ method: String) throws -> URLRequest {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    guard !token.isEmpty, path.hasPrefix("/api/"),
      let url = URL(string: path, relativeTo: endpoint)?.absoluteURL,
      url.host == endpoint.host, url.scheme == endpoint.scheme, url.port == endpoint.port
    else { throw CancellationError() }
    var request = URLRequest(url: url)
    request.httpMethod = method
    applyFinanceHeaders(&request, method: method, url: url)
    applyBuildHeaders(&request, method: method, url: url)
    // The API receives the request. The app that opened the page is its origin, as at sign-in.
    if method != "GET" { request.setValue((adminOrigin ?? endpoint).absoluteString, forHTTPHeaderField: "Origin") }
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    return request
  }
  /// `renewed`: the request already went out with a newer bearer, so a refusal now is final.
  private func check(
    _ response: URLResponse, for request: URLRequest, _ data: Data = Data(),
    renewed: Bool = false, allowNotModified: Bool = false, requestBody: [String: Any]? = nil
  ) throws {
    guard isActive else { throw CancellationError() }
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    let ok = (200..<300).contains(response.statusCode) || (allowNotModified && response.statusCode == 304)
    guard ok else {
      if let path = request.url.flatMap(Self.apiPath(of:)) {
        evictReadFailure(path: path, method: request.httpMethod ?? "GET", body: requestBody,
                         status: response.statusCode, renewalAttempted: renewed)
      }
      let body = ChatValue.decodeJSON(data)
      let detail = body?["error"]["message"].text
      throw ChatFailure(
        message: detail.flatMap { $0.isEmpty ? nil : $0 }
          ?? HTTPURLResponse.localizedString(forStatusCode: response.statusCode),
        status: response.statusCode, code: body?["error"]["code"].text ?? "",
        details: body?["error"]["details"] ?? .null)
    }
  }
  /// The same request with the bearer held now, or nil while that is still the refused one.
  private func reissued(_ request: URLRequest) -> URLRequest? {
    credentialLock.withLock {
      let bearer = "Bearer \(token)"
      guard !token.isEmpty, request.value(forHTTPHeaderField: "Authorization") != bearer else { return nil }
      var next = request
      next.setValue(bearer, forHTTPHeaderField: "Authorization")
      return next
    }
  }

  @MainActor private func renewed(_ request: URLRequest, stream: Bool) async -> URLRequest? {
    guard isActive else { return nil }
    let refused = request.value(forHTTPHeaderField: "Authorization").map { String($0.dropFirst("Bearer ".count)) }
    if let refused, let source = ChatSessionSource.current, source.issued(refused) {
      // A bearer is refused before the request is acted on, so a write is sent again too.
      if reissued(request) == nil, let next = await source.renew(refused) { replaceToken(next) }
      return reissued(request)
    }
    if reissued(request) == nil { authorizationFailed?() }
    // The page renews in its own time: only a read is replayed, and its screen reopens a stream.
    let method = request.httpMethod ?? "GET"
    let reads = method == "GET" || request.url.flatMap(Self.apiPath(of:))
      .map { ChatReadCache.isReadOnlyPost(path: $0, method: method) } == true
    guard reads, !stream, !Task.isCancelled else { return nil }
    if let next = reissued(request) { return next }
    guard authorizationFailed != nil else { return nil }
    let revision = credentialRevision
    return await withTaskGroup(of: URLRequest?.self) { group in
      group.addTask { @MainActor in
        for await next in self.$credentialRevision.values where next != revision { return self.reissued(request) }
        return nil
      }
      // An imported session or an unavailable refresh may never send a replacement.
      group.addTask {
        try? await Task.sleep(for: .seconds(5))
        return nil
      }
      let next = await group.next() ?? nil
      group.cancelAll()
      return next
    }
  }

  private func withRenewal<T>(
    _ request: URLRequest, stream: Bool = false, read: (URLRequest, Bool) async throws -> T
  ) async throws -> T {
    do {
      return try await read(request, false)
    } catch let failure as ChatFailure where failure.status == 401 {
      let retry = await renewed(request, stream: stream)
      try Task.checkCancellation()
      guard let retry else {
        if !isActive { ChatReadCache.shared.retireScope(cacheScope, generation: generation) }
        throw failure
      }
      return try await read(retry, true)
    }
  }

  private func responsePayload(
    for request: URLRequest, allowNotModified: Bool = false, requestBody: [String: Any]? = nil,
    send: (URLRequest) async throws -> (Data, URLResponse)
  ) async throws -> (Data, HTTPURLResponse) {
    try await withRenewal(request) { request, renewed in
      let (data, response) = try await send(request)
      try check(response, for: request, data, renewed: renewed,
                allowNotModified: allowNotModified, requestBody: requestBody)
      guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      return (data, http)
    }
  }
}

extension ChatAPI {
  func download(_ path: String, to destination: URL) async throws {
    try await withRenewal(request(path, "GET")) { req, renewed in
      let (temporary, response) = try await session.download(for: req, delegate: taskDelegate())
      defer { try? FileManager.default.removeItem(at: temporary) }
      var detail = Data()
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode),
        let handle = try? FileHandle(forReadingFrom: temporary) {
        defer { try? handle.close() }
        detail = (try? handle.read(upToCount: 65_536)) ?? Data()
      }
      try check(response, for: req, detail, renewed: renewed)
      try Task.checkCancellation()
      guard isActive else { throw CancellationError() }
      #if os(iOS)
      try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: temporary.path)
      #endif
      try FileManager.default.moveItem(at: temporary, to: destination)
    }
  }

  func buildRequest(_ path: String, _ method: String) throws -> URLRequest { try request(path, method) }
  func executeDeltaPayload(
    for req: URLRequest, allowNotModified: Bool, requestBody: [String: Any]?
  ) async throws -> (Data, HTTPURLResponse) {
    try await responsePayload(for: req, allowNotModified: allowNotModified, requestBody: requestBody) {
      try await performData($0)
    }
  }
  func directMessagePath(for user: String) async throws -> String {
    try await conversationPath(with: user) { try await get("/api/v1/messaging/dm/" + user, "POST", [:]) }
  }
  func agentConversationPath(for agent: String) async throws -> String {
    try await conversationPath(with: agent) {
      try await get("/api/v1/messaging/channels/conversations", "POST", ["agentIds": [agent], "userIds": [String]()])
    }
  }
  private func conversationPath(with id: String, open: () async throws -> ChatValue) async throws -> String {
    guard UUID(uuidString: id) != nil else { throw ChatFailure(message: L("Conversation unavailable")) }
    let room = try await open()
    guard isActive, UUID(uuidString: room.id) != nil else { throw ChatFailure(message: L("Conversation unavailable")) }
    return "/channels/" + room.id
  }
  func bytes(_ path: String) async throws -> Data {
    try await responsePayload(for: request(path, "GET")) { try await performData($0) }.0
  }
  func previewBytes(_ path: String, body: Data) async throws -> Data {
    var req = try request(path, "POST")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = body
    return try await responsePayload(for: req) { try await performData($0) }.0
  }

  private func taskDelegate(progress: (@Sendable (Double) -> Void)? = nil) -> URLSessionTaskDelegate? {
    guard usesPooledSession else { return progress.map(ChatUploadProgress.init) }
    return ChatTaskTagDelegate(tag: instanceID, activeFlag: activeFlag, report: progress)
  }

  private func performData(_ request: URLRequest) async throws -> (Data, URLResponse) {
    guard isActive else { throw CancellationError() }
    return try await session.data(for: request, delegate: taskDelegate())
  }

  func activitySocket() throws -> URLSessionWebSocketTask {
    try socket("/api/v1/messaging/activity")
  }

  /// A socket to the same server, authorised by the bearer header: the token never rides in the address.
  func socket(_ path: String) throws -> URLSessionWebSocketTask {
    var request = try self.request(path, "GET")
    guard let source = request.url,
      var components = URLComponents(url: source, resolvingAgainstBaseURL: false)
    else { throw URLError(.badURL) }
    components.scheme = source.scheme == "https" ? "wss" : "ws"
    guard let socketURL = components.url else { throw URLError(.badURL) }
    request.url = socketURL
    request.timeoutInterval = 10
    let socket = session.webSocketTask(with: request)
    socket.taskDescription = instanceID
    guard isActive else {
      socket.cancel()
      throw CancellationError()
    }
    return socket
  }

  func postEventStream(_ path: String, _ body: [String: Any]) async throws -> URLSession.AsyncBytes {
    var req = try request(path, "POST")
    req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try JSONSerialization.data(withJSONObject: body)
    return try await openStream(req)
  }
  func openStream(_ request: URLRequest) async throws -> URLSession.AsyncBytes {
    try await withRenewal(request, stream: true) { request, renewed in
      let (bytes, response) = try await session.bytes(for: request, delegate: taskDelegate())
      try check(response, for: request, renewed: renewed)
      return bytes
    }
  }
  func upload(
    _ bytes: Data, name: String, mime: String, path: String = "/api/v1/knowledge/uploads",
    method: String = "POST", fields: [String: String] = [:], progress: (@Sendable (Double) -> Void)? = nil
  ) async throws -> ChatValue {
    let boundary = UUID().uuidString
    let name = name.components(separatedBy: CharacterSet(charactersIn: "\"\\\r\n")).joined(separator: "_")
    var req = try request(path, method)
    req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
    var head = Data()
    for (key, value) in fields {
      guard key.allSatisfy({ $0.isLetter || $0.isNumber }) else { throw URLError(.badURL) }
      head.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n".utf8))
    }
    head.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; ".utf8))
    head.append(Data("filename=\"\(name)\"\r\nContent-Type: \(mime)\r\n\r\n".utf8))
    let tail = Data("\r\n--\(boundary)--\r\n".utf8)
    let result: Data
    if method == "POST", bytes.count > 256 * 1024 {
      let bodyURL = FileManager.default.temporaryDirectory.appendingPathComponent("upload-\(boundary).tmp")
      defer { try? FileManager.default.removeItem(at: bodyURL) }
      var options: Data.WritingOptions = .withoutOverwriting
      #if os(iOS)
      options.insert(.completeFileProtection)
      #endif
      try head.write(to: bodyURL, options: options)
      do {
        let handle = try FileHandle(forWritingTo: bodyURL)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: bytes)
        try handle.write(contentsOf: tail)
      }
      result = try await responsePayload(for: req) { try await session.upload(for: $0, fromFile: bodyURL, delegate: taskDelegate(progress: progress)) }.0
    } else {
      var data = Data(capacity: head.count + bytes.count + tail.count)
      data.append(head)
      data.append(bytes)
      data.append(tail)
      result = try await responsePayload(for: req) { try await session.upload(for: $0, from: data, delegate: taskDelegate(progress: progress)) }.0
    }
    guard let decoded = ChatValue.decodeJSON(result) else { throw URLError(.cannotDecodeContentData) }
    return decoded["data"]
  }
}

import Combine
import Foundation

final class ChatAPI: ObservableObject {
  @Published private(set) var sections: ChannelPanel?
  @Published var adminScreen: AdminSnapshot?
  let isAdminPage: Bool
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
  var cachedHome: ChannelsHomeData?
  @Published private(set) var credentialRevision = 0
  private let children = NSHashTable<ChatAPI>.weakObjects()
  let teams: [ChatValue]
  private let teamDirectoryJSON: String
  let owner: String
  @Published private(set) var path: String
  private(set) var highlightMessageID: String?
  let nativeBrowserClientID: String?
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
  private let ownsSession: Bool
  var authorizationFailed: (() -> Void)?
  init?(_ grant: [String: String], _ origin: String, drafts: ChatDrafts?,
        configuration config: URLSessionConfiguration = .ephemeral, sharedSession: URLSession? = nil) {
    guard let origin = URL(string: origin), origin.user == nil, origin.password == nil,
      origin.scheme == "https"
        || (origin.scheme == "http"
          && ["127.0.0.1", "localhost", "::1"].contains(origin.host ?? "")),
      let owner = grant["owner"], let path = grant["path"], let user = grant["userId"],
      let team = grant["teamId"], let organization = grant["organizationId"],
      let generation = grant["generation"], !generation.isEmpty,
      let token = grant["token"], !token.isEmpty
    else { return nil }
    isAdminPage = grant["adminPage"] != nil && path.hasPrefix("/admin/")
    self.sections = Self.sectionModel(grant)
    teamDirectoryJSON = grant["teams"] ?? "[]"
    self.teams =
      (try? JSONDecoder().decode([ChatValue].self, from: Data(teamDirectoryJSON.utf8))) ?? []
    self.owner = owner
    self.path = path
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
    self.adminOrigin = grant["adminOrigin"].flatMap(URL.init(string:))
    self.teamGoogleReviewURL = grant["teamGoogleReviewURL"].flatMap(URL.init(string:))
    self.endpoint = origin
    self.token = token
    config.httpShouldSetCookies = false; config.urlCache = nil
    self.ownsSession = sharedSession == nil
    self.session = sharedSession ?? URLSession(configuration: config, delegate: ChatRedirects(), delegateQueue: nil)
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
      .init(name: "chat", value: route + "?message=" + message.id)
    ]
    return target.url
  }

  private static func sectionModel(_ grant: [String: String]) -> ChannelPanel? {
    guard let value = grant["sections"], !value.isEmpty, let path = grant["path"] else { return nil }
    let cleanPath = String(path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
    guard let model = try? JSONDecoder().decode(ChannelPanel.self, from: Data(value.utf8)),
      model.id == cleanPath else { return nil }
    return model
  }
  func renew(_ grant: [String: String], _ origin: String) {
    guard grant["generation"] == generation, grant["teamId"] == teamID, grant["userId"] == userID,
      grant["organizationId"] == drafts.scope.organization,
      let grantPath = grant["path"],
      grantPath.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first
        == path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first,
      URL(string: origin) == endpoint, let replacement = grant["token"],
      !replacement.isEmpty
    else { return }
    if path != grantPath { path = grantPath }
    highlightMessageID = grant["highlightMessageId"].flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
    let next = Self.sectionModel(grant)
    if next != sections { sections = next }
    replaceToken(replacement)
  }
  func updatePath(_ nextPath: String) {
    guard path != nextPath else { return }
    path = nextPath
    highlightMessageID = nil
  }
  /// All pages admitted by the home follow the same renewal and retirement.
  func childPage(_ path: String) -> ChatAPI? {
    credentialLock.lock()
    defer { credentialLock.unlock() }
    guard !token.isEmpty else { return nil }
    var grant = ["owner": owner, "path": path, "generation": generation, "userId": userID,
      "teamId": teamID, "organizationId": organizationID, "token": token,
      "messageLinkEntry": messageLinkEntry?.absoluteString ?? "", "teams": teamDirectoryJSON]
    grant["nativeBrowserClientId"] = nativeBrowserClientID
    grant["adminOrigin"] = adminOrigin?.absoluteString
    grant["teamGoogleReviewURL"] = teamGoogleReviewURL?.absoluteString
    guard let page = ChatAPI(grant, endpoint.absoluteString, drafts: drafts, sharedSession: session) else { return nil }
    page.authorizationFailed = { [weak self] in self?.authorizationFailed?() }
    children.add(page)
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
  /// `transcript: false` when the page is already on screen and its conversation reads its own messages.
  @MainActor func preparePage(transcript: Bool = true) async throws -> ChatDirectory {
    if let preparedDirectory { return preparedDirectory }
    if let preparation { return try await preparation.value }
    let task = Task { () throws -> ChatDirectory in
      let directory = try await ChatDirectory.read(self)
      if transcript, let target = directory.transcript(at: path) {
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

  deinit { if ownsSession { session.invalidateAndCancel() } }

  func retire() {
    preparation?.cancel()
    for page in children.allObjects { page.retire() }
    children.removeAllObjects()
    cachedHome = nil
    credentialLock.lock()
    token = ""
    credentialLock.unlock()
    if ownsSession { session.getAllTasks { tasks in tasks.forEach { $0.cancel() } } }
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
    applyFinanceHeaders(&request, method: method, url: url)
    if method != "GET" { request.setValue(endpoint.absoluteString, forHTTPHeaderField: "Origin") }
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    return request
  }
  private func check(
    _ response: URLResponse, for request: URLRequest, _ data: Data = Data(),
    notifyRenewal: Bool = true, allowNotModified: Bool = false, requestBody: [String: Any]? = nil
  ) throws {
    guard isActive else { throw CancellationError() }
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    if response.statusCode == 401 && notifyRenewal {
      DispatchQueue.main.async { [weak self] in
        guard let self, self.isActive, self.usesCurrentBearer(request) else { return }
        self.authorizationFailed?()
      }
    }
    let ok = (200..<300).contains(response.statusCode) || (allowNotModified && response.statusCode == 304)
    guard ok else {
      if let url = request.url, let components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
        let rawPath = components.percentEncodedPath + (components.percentEncodedQuery.map { "?\($0)" } ?? "")
        evictReadFailure(path: rawPath, method: request.httpMethod ?? "GET", body: requestBody,
                         status: response.statusCode, renewalAttempted: !notifyRenewal)
      }
      let body = try? JSONDecoder().decode(ChatValue.self, from: data)
      let detail = body?["error"]["message"].text
      throw ChatFailure(
        message: detail.flatMap { $0.isEmpty ? nil : $0 }
          ?? HTTPURLResponse.localizedString(forStatusCode: response.statusCode),
        status: response.statusCode, code: body?["error"]["code"].text ?? "",
        details: body?["error"]["details"] ?? .null)
    }
  }
  private func usesCurrentBearer(_ request: URLRequest) -> Bool {
    credentialLock.withLock {
      request.value(forHTTPHeaderField: "Authorization") == "Bearer \(token)"
    }
  }

  @MainActor private func waitForReplacement(of request: URLRequest) async -> Bool {
    guard isActive, !Task.isCancelled else { return false }
    if !usesCurrentBearer(request) { return true }
    guard authorizationFailed != nil else { return false }
    let revision = credentialRevision
    return await withTaskGroup(of: Bool.self) { group in
      group.addTask { @MainActor in
        for await next in self.$credentialRevision.values where next != revision {
          return self.isActive && !self.usesCurrentBearer(request)
        }
        return false
      }
      // An imported session or an unavailable refresh may never send a replacement.
      group.addTask {
        try? await Task.sleep(for: .seconds(5))
        return false
      }
      let replaced = await group.next() ?? false
      group.cancelAll()
      return replaced
    }
  }

  private func withRenewal<T>(
    _ request: URLRequest, path: String, read: (URLRequest, Bool) async throws -> T
  ) async throws -> T {
    do {
      return try await read(request, true)
    } catch let failure as ChatFailure where failure.status == 401
      && (request.httpMethod == "GET" || ChatReadCache.isReadOnlyPost(path: path, method: request.httpMethod ?? "")) {
      // Only replay a read after the shell renewed this route's grant.
      let replaced = await waitForReplacement(of: request)
      try Task.checkCancellation()
      guard replaced else {
        if !isActive { ChatReadCache.shared.retireScope(cacheScope, generation: generation) }
        throw failure
      }
      var retry = try self.request(path, request.httpMethod ?? "GET")
      retry.httpBody = request.httpBody
      for (key, value) in request.allHTTPHeaderFields ?? [:] where key.caseInsensitiveCompare("Authorization") != .orderedSame {
        retry.setValue(value, forHTTPHeaderField: key)
      }
      guard retry.value(forHTTPHeaderField: "Authorization") != request.value(forHTTPHeaderField: "Authorization")
      else { throw failure }
      return try await read(retry, false)
    }
  }

  private func responseData(for request: URLRequest, path: String) async throws -> Data {
    try await responsePayload(for: request, path: path, allowNotModified: false, requestBody: nil).0
  }

  private func responsePayload(
    for request: URLRequest, path: String, allowNotModified: Bool, requestBody: [String: Any]?
  ) async throws -> (Data, HTTPURLResponse) {
    try await withRenewal(request, path: path) { req, notify in
      let (data, response) = try await session.data(for: req)
      try check(
        response, for: req, data, notifyRenewal: notify,
        allowNotModified: allowNotModified, requestBody: requestBody
      )
      guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      return (data, http)
    }
  }
}

extension ChatAPI {
  func download(_ path: String, to destination: URL) async throws {
    try await withRenewal(request(path, "GET"), path: path) { req, notify in
      let (temporary, response) = try await session.download(for: req)
      defer { try? FileManager.default.removeItem(at: temporary) }
      var detail = Data()
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode),
        let handle = try? FileHandle(forReadingFrom: temporary) {
        defer { try? handle.close() }
        detail = (try? handle.read(upToCount: 65_536)) ?? Data()
      }
      try check(response, for: req, detail, notifyRenewal: notify)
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
    for req: URLRequest, path: String, allowNotModified: Bool, requestBody: [String: Any]?
  ) async throws -> (Data, HTTPURLResponse) {
    try await responsePayload(for: req, path: path, allowNotModified: allowNotModified, requestBody: requestBody)
  }
  func directMessagePath(for user: String) async throws -> String {
    guard UUID(uuidString: user) != nil else { throw ChatFailure(message: L("Conversation unavailable")) }
    let room = try await get("/api/v1/messaging/dm/" + user, "POST", [:])
    guard isActive, UUID(uuidString: room.id) != nil else {
      throw ChatFailure(message: L("Conversation unavailable"))
    }
    return "/channels/" + room.id
  }
  func agentConversationPath(for agent: String) async throws -> String {
    guard UUID(uuidString: agent) != nil else { throw ChatFailure(message: L("Conversation unavailable")) }
    let room = try await get("/api/v1/messaging/channels/conversations", "POST",
                             ["agentIds": [agent], "userIds": [String]()])
    guard isActive, UUID(uuidString: room.id) != nil else {
      throw ChatFailure(message: L("Conversation unavailable"))
    }
    return "/channels/" + room.id
  }
  func bytes(_ path: String) async throws -> Data {
    try await responseData(for: request(path, "GET"), path: path)
  }
  func previewBytes(_ path: String, body: Data) async throws -> Data {
    var req = try request(path, "POST")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = body
    return try await responseData(for: req, path: path)
  }

  func activitySocket() throws -> URLSessionWebSocketTask {
    var request = try self.request("/api/v1/messaging/activity", "GET")
    guard let source = request.url,
      var components = URLComponents(url: source, resolvingAgainstBaseURL: false)
    else { throw URLError(.badURL) }
    components.scheme = source.scheme == "https" ? "wss" : "ws"
    guard let socketURL = components.url else { throw URLError(.badURL) }
    request.url = socketURL
    request.timeoutInterval = 10
    let socket = session.webSocketTask(with: request)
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
    let (bytes, response) = try await session.bytes(for: req)
    try check(response, for: req)
    return bytes
  }
  func upload(
    _ bytes: Data, name: String, mime: String, path: String = "/api/v1/knowledge/uploads",
    method: String = "POST", fields: [String: String] = [:]
  ) async throws -> ChatValue {
    let boundary = UUID().uuidString
    let name = name.components(separatedBy: CharacterSet(charactersIn: "\"\\\r\n")).joined(
      separator: "_")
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
    let response: URLResponse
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
      (result, response) = try await session.upload(for: req, fromFile: bodyURL)
    } else {
      var data = Data(capacity: head.count + bytes.count + tail.count)
      data.append(head)
      data.append(bytes)
      data.append(tail)
      (result, response) = try await session.upload(for: req, from: data)
    }
    try check(response, for: req, result)
    return try JSONDecoder().decode(ChatValue.self, from: result)["data"]
  }
}

extension ChatAPI {
  func stream(
    _ thread: String, after: String, connected: (@MainActor () async -> Void)? = nil,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    try await eventStream("/api/v1/messaging/threads/\(thread)/stream", after: after,
                          connected: connected, receive: receive)
  }

  func channelEvents(
    after: String, connected: @escaping @MainActor () async -> Void,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    try await eventStream("/api/v1/messaging/events/stream", after: after, connected: connected, receive: receive)
  }

  private func eventStream(
    _ path: String, after: String, connected: (@MainActor () async -> Void)? = nil,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    var request = try request(path, "GET")
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    if !after.isEmpty { request.setValue(after, forHTTPHeaderField: "Last-Event-ID") }
    let (stream, response) = try await session.bytes(for: request)
    try check(response, for: request)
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
        let value = try? JSONDecoder().decode(ChatValue.self, from: Data(line.dropFirst(5).utf8)) {
        await receive(name, id, value)
        name = ""
        id = ""
      }
    }
  }
}

extension ChatAPI {
  /// One subscription per visible home or transcript. A reconnect also refreshes through the
  /// current entitlement, as a replay cannot recover every change.
  @MainActor func followChannels(
    after: String, connected: @escaping @MainActor () -> Void,
    receive: @escaping @MainActor (String, String, ChatValue) -> Void
  ) async {
    var cursor = after
    var pause: Duration = .milliseconds(1500)
    while isActive && !Task.isCancelled {
      let began = Date()
      do {
        try await channelEvents(after: cursor, connected: {
          if self.isActive && !Task.isCancelled { connected() }
        }, receive: { name, id, envelope in
          guard self.isActive, !Task.isCancelled else { return }
          if !id.isEmpty { cursor = id }
          let event = name.isEmpty ? envelope["type"].text : name
          receive(event, id, envelope["data"])
        })
      } catch where Task.isCancelled { return } catch {}
      pause = Date().timeIntervalSince(began) > 10 ? .milliseconds(1500) : min(pause * 2, .seconds(15))
      do { try await Task.sleep(for: pause) } catch { return }
    }
  }
}

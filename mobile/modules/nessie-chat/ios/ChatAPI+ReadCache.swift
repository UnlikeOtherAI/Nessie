import Foundation

extension ChatAPI {
  func applyFinanceHeaders(_ request: inout URLRequest, method: String, url: URL) {
    guard method == "GET" else { return }
    if ["/api/v1/finance/me/receipts", "/api/v1/finance/expense-review"].contains(url.path),
      URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(where: { $0.name == "id" }) == true {
      request.setValue("1", forHTTPHeaderField: "x-nessie-employee-receipt-history")
    }
    if url.path.hasPrefix("/api/v1/finance/payroll/periods/") {
      request.setValue("1", forHTTPHeaderField: "x-nessie-payroll-reporting-timezone")
    }
    if url.path == "/api/v1/finance/access/payroll" {
      request.setValue("1", forHTTPHeaderField: "x-nessie-payroll-self-assignment")
    }
    if url.path.hasPrefix("/api/v1/finance/cash/receipts/"), UUID(uuidString: url.lastPathComponent) != nil {
      request.setValue("3", forHTTPHeaderField: "x-nessie-finance-receipt-detail")
    }
  }

  /// A build's report carries its revision, coverage and set-up only for an app that says it can read them
  /// (`BUILD_EVIDENCE_HEADER` in `packages/schemas/src/dev-builds.ts`).
  func applyBuildHeaders(_ request: inout URLRequest, method: String, url: URL) {
    guard method == "GET" else { return }
    let parts = url.path.split(separator: "/").map(String.init)
    guard parts.starts(with: ["api", "v1", "executors", "dev"]) else { return }
    let builds = parts.count <= 6 && parts.dropFirst(4).first == "builds"
    let ticket = parts.count == 6 && parts[4] == "work"
    if builds || ticket { request.setValue("1", forHTTPHeaderField: "x-nessie-build-evidence") }
    if ticket { request.setValue("1", forHTTPHeaderField: "x-nessie-ticket-usage-detail") }
  }

  /// The path and query of a request, as the cache spells them.
  static func apiPath(of url: URL) -> String? {
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
    return parts.percentEncodedPath + (parts.percentEncodedQuery.map { "?" + $0 } ?? "")
  }

  /// Persistent team- and principal-scoped key used to isolate disk cache entries across launches.
  var cacheScope: String {
    ChatReadCache.scope(origin: endpoint.absoluteString, user: userID, organization: organizationID, team: teamID)
  }

  /// Admin (`/admin*`) and Finance (`/finance*`) routes never use native delta caching or disk persistence.
  var allowsDeltaCache: Bool {
    !isAdminPage
      && path != "/admin" && !path.hasPrefix("/admin/")
      && path != "/finance" && !path.hasPrefix("/finance/")
  }

  /// Synchronously reads the last cached `data` payload (memory or disk) for this scope and API path
  /// so screens paint immediately on revisit or cold launch and delta-refresh in the background.
  func cachedGet(_ path: String) -> ChatValue? {
    cachedPage(path).map { AgentDisplayName.relabelled($0, path: path) }?["data"]
  }

  func cachedPage(_ path: String, method: String = "GET", body: [String: Any]? = nil) -> ChatValue? {
    guard allowsDeltaCache else { return nil }
    return ChatReadCache.shared.record(scope: cacheScope, path: path, method: method, body: body)?.value
  }

  /// A previous answer for this sign-in only. Disk entries have an empty generation.
  func sessionValue(_ path: String) -> ChatValue? {
    guard isActive, let record = cachedRecord(path: path, method: "GET", body: nil),
      record.generation == generation, case .object(let envelope) = record.value else { return nil }
    return envelope["data"]
  }

  func cachedSyncAt(_ path: String) -> String? {
    guard allowsDeltaCache else { return nil }
    return ChatReadCache.shared.record(scope: cacheScope, path: path)?.syncAt
  }

  func resolveCachedRead(path: String, method: String, body: [String: Any]?) -> ChatValue? {
    guard allowsDeltaCache else { return nil }
    return ChatReadCache.shared.freshRecord(
      scope: cacheScope, generation: generation, path: path, method: method, body: body
    )?.value
  }

  func cachedRecord(path: String, method: String, body: [String: Any]?) -> ChatReadCache.Record? {
    guard allowsDeltaCache else { return nil }
    return ChatReadCache.shared.record(scope: cacheScope, path: path, method: method, body: body)
  }

  func noteMutation() {
    ChatReadCache.shared.noteMutation(generation: generation)
    ChatInFlightReads.shared.noteMutation()
  }

  func noteMutationBeforeWrite(path: String, method: String) {
    let upper = method.uppercased()
    guard upper != "GET", !ChatReadCache.isReadOnlyPost(path: path, method: upper) else { return }
    ChatReadCache.shared.noteMutation(generation: generation)
    ChatInFlightReads.shared.noteMutation()
  }

  func attachDeltaHeaders(
    to request: inout URLRequest,
    path: String,
    method: String,
    body: [String: Any]?,
    cached: ChatReadCache.Record?,
    includeValidators: Bool = true
  ) {
    guard allowsDeltaCache, ChatReadCache.isCacheable(path: path, method: method) else { return }
    request.setValue("1", forHTTPHeaderField: "X-Nessie-Native-Delta")
    guard includeValidators, let cached else { return }
    if let etag = cached.etag, !etag.isEmpty {
      request.setValue(etag, forHTTPHeaderField: "If-None-Match")
    }
    if let base = cached.deltaBase, !base.isEmpty {
      request.setValue(base, forHTTPHeaderField: "X-Nessie-Delta-Base")
    }
  }

  func resolveDeltaResponse(
    path: String,
    method: String,
    body: [String: Any]?,
    status: Int,
    headers: [AnyHashable: Any],
    data: Data,
    cached: ChatReadCache.Record?,
    requestStartedAt: TimeInterval = Date().timeIntervalSinceReferenceDate,
    requestEpoch: UInt64? = nil
  ) -> ChatValue? {
    guard isActive else { return nil }
    let header: (String) -> String? = { name in
      for (key, value) in headers {
        if String(describing: key).caseInsensitiveCompare(name) == .orderedSame {
          let text = String(describing: value).trimmingCharacters(in: .whitespacesAndNewlines)
          return text.isEmpty ? nil : text
        }
      }
      return nil
    }
    let etag = header("ETag")
    let deltaHash = header("X-Nessie-Delta-Hash")
    let deltaBase = header("X-Nessie-Delta-Base")
    let deltaMode = header("X-Nessie-Delta-Mode")?.lowercased()
    let baseHash = header("X-Nessie-Delta-Base-Hash")
    let syncAt = header("X-Nessie-Sync-At")
    let targetHash = deltaHash ?? NativeDeltaCodec.parseEtagHash(etag)

    if status == 304 || deltaMode == "not-modified" {
      guard let cached else { return nil }
      return ChatReadCache.shared.touch(
        scope: cacheScope, generation: generation, path: path, method: method, body: body,
        deltaBase: deltaBase, syncAt: syncAt, expectedEtag: cached.etag, expectedHash: cached.contentHash,
        now: requestStartedAt, expectedEpoch: requestEpoch
      )
    }

    let decoded: ChatValue
    if data.isEmpty {
      decoded = .null
    } else if let parsed = ChatValue.decodeJSON(data) {
      decoded = parsed
    } else {
      return nil
    }

    if deltaMode == "patch" {
      guard let cached else { return nil }
      if let expectedBase = baseHash, let localHash = cached.contentHash, expectedBase != localHash {
        ChatReadCache.shared.evict(scope: cacheScope, path: path, method: method, body: body)
        return nil
      }
      guard let merged = NativeDeltaCodec.applyDelta(base: cached.value, patch: decoded) else {
        ChatReadCache.shared.evict(scope: cacheScope, path: path, method: method, body: body)
        return nil
      }
      let mergedHash = NativeDeltaCodec.canonicalHash(merged)
      if let targetHash, targetHash != mergedHash {
        ChatReadCache.shared.evict(scope: cacheScope, path: path, method: method, body: body)
        return nil
      }
      let effectiveEtag = etag ?? targetHash.map { "W/\"nd1-\($0)\"" }
      ChatReadCache.shared.store(
        scope: cacheScope, generation: generation, path: path, method: method, body: body,
        value: merged, etag: effectiveEtag, deltaBase: deltaBase, contentHash: mergedHash, syncAt: syncAt,
        now: requestStartedAt, expectedEpoch: requestEpoch
      )
      return merged
    }

    if allowsDeltaCache && ChatReadCache.isCacheable(path: path, method: method) {
      let effectiveEtag = etag ?? targetHash.map { "W/\"nd1-\($0)\"" }
      ChatReadCache.shared.store(
        scope: cacheScope, generation: generation, path: path, method: method, body: body,
        value: decoded, etag: effectiveEtag, deltaBase: deltaBase, contentHash: targetHash, syncAt: syncAt,
        now: requestStartedAt, expectedEpoch: requestEpoch
      )
    }
    return decoded
  }

  func evictReadFailure(
    path: String, method: String = "GET", body: [String: Any]? = nil,
    status: Int, renewalAttempted: Bool = false
  ) {
    if status == 401 {
      // Routine token expiry retires in-memory freshness only; wipe disk only if renewal failed.
      if renewalAttempted {
        ChatReadCache.shared.retireScope(cacheScope, generation: generation)
      } else {
        ChatReadCache.shared.retire(generation)
      }
      ChatInFlightReads.shared.noteMutation()
    } else if status == 404 || status == 410
      || (status == 403 && (method.uppercased() == "GET" || ChatReadCache.isReadOnlyPost(path: path, method: method))) {
      // Run subtree eviction even on non-cacheable paths (e.g. /messages?updatedSince=).
      if allowsDeltaCache {
        ChatReadCache.shared.evictSubtree(scope: cacheScope, path: path, method: method, body: body)
      }
      ChatInFlightReads.shared.noteMutation()
    }
  }

  func page(
    _ path: String, _ method: String = "GET", _ body: [String: Any]? = nil,
    forceNetwork: Bool = false, headers: [String: String] = [:]
  ) async throws -> ChatValue {
    AgentDisplayName.relabelled(
      try await pageWithSync(path, method, body, forceNetwork: forceNetwork, headers: headers).value, path: path)
  }

  @discardableResult
  func get(
    _ path: String, _ method: String = "GET", _ body: [String: Any]? = nil,
    forceNetwork: Bool = false, headers: [String: String] = [:]
  ) async throws -> ChatValue {
    try await page(path, method, body, forceNetwork: forceNetwork, headers: headers)["data"]
  }

  func pageWithSync(
    _ path: String, _ method: String = "GET", _ body: [String: Any]? = nil,
    forceNetwork: Bool = false, headers: [String: String] = [:]
  ) async throws -> (value: ChatValue, syncAt: String?) {
    noteMutationBeforeWrite(path: path, method: method)
    defer { noteMutationBeforeWrite(path: path, method: method) }
    if !forceNetwork, headers.isEmpty, let cached = resolveCachedRead(path: path, method: method, body: body) {
      return (cached, cachedSyncAt(path))
    }
    let execute: () async throws -> (ChatValue, String?) = { [self] in
      let cached = cachedRecord(path: path, method: method, body: body)
      let first = try await performDeltaRequest(
        path: path, method: method, body: body, cached: cached, includeValidators: true, headers: headers
      )
      if let resolved = first.resolved {
        return (resolved, first.syncAt ?? cachedSyncAt(path))
      }
      let recovered = try await performDeltaRequest(
        path: path, method: method, body: body, cached: nil, includeValidators: false, headers: headers
      )
      guard let resolved = recovered.resolved else { throw URLError(.cannotDecodeContentData) }
      return (resolved, recovered.syncAt)
    }
    if method.uppercased() == "GET", body == nil, headers.isEmpty {
      let baseKey = "\(instanceID)|\(cacheScope)|\(generation)|\(forceNetwork ? "1" : "0")|\(ChatReadCache.normalizePath(path))"
      return try await ChatInFlightReads.shared.run(baseKey: baseKey, operation: execute)
    }
    return try await execute()
  }

  private func performDeltaRequest(
    path: String, method: String, body: [String: Any]?,
    cached: ChatReadCache.Record?, includeValidators: Bool, headers: [String: String]
  ) async throws -> (resolved: ChatValue?, syncAt: String?) {
    let startedAt = Date().timeIntervalSinceReferenceDate
    let requestEpoch = ChatReadCache.shared.currentEpoch()
    var req = try buildRequest(path, method)
    if let body {
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      req.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    for (key, value) in headers { req.setValue(value, forHTTPHeaderField: key) }
    attachDeltaHeaders(
      to: &req, path: path, method: method, body: body, cached: cached, includeValidators: includeValidators
    )
    let (data, http) = try await executeDeltaPayload(
      for: req, allowNotModified: includeValidators && cached != nil, requestBody: body
    )
    let syncAt = http.value(forHTTPHeaderField: "X-Nessie-Sync-At")
    try Task.checkCancellation()
    let resolved = resolveDeltaResponse(
      path: path, method: method, body: body, status: http.statusCode,
      headers: http.allHeaderFields, data: data, cached: cached,
      requestStartedAt: startedAt, requestEpoch: requestEpoch
    )
    return (resolved, syncAt)
  }
}

/// Shared ephemeral `URLSession` pool keyed by origin so Channels, Clients, and child pages
/// reuse warm HTTP/2 + TLS connections instead of performing a fresh handshake per screen.
final class ChatSessionPool: @unchecked Sendable {
  static let shared = ChatSessionPool()
  private let lock = NSLock()
  private var sessions: [String: URLSession] = [:]

  func session(for origin: URL) -> URLSession {
    let key = origin.absoluteString
    return lock.withLock {
      if let existing = sessions[key] { return existing }
      let config = URLSessionConfiguration.ephemeral
      config.httpShouldSetCookies = false
      config.urlCache = nil
      config.httpMaximumConnectionsPerHost = 12
      let created = URLSession(configuration: config, delegate: ChatRedirects(), delegateQueue: nil)
      sessions[key] = created
      return created
    }
  }
}

/// Coalesces identical in-flight GET reads per `(instanceID, scope, generation, mutationVersion, path, forceNetwork)`
/// so concurrent views on one `ChatAPI` share one network round trip without crossing mutation boundaries.
final class ChatInFlightReads: @unchecked Sendable {
  static let shared = ChatInFlightReads()
  private let lock = NSLock()
  private var tasks: [String: ChatReadTask<(ChatValue, String?)>] = [:]
  private var mutationVersion: UInt64 = 0

  func noteMutation() {
    lock.withLock {
      mutationVersion &+= 1
      tasks.removeAll()
    }
  }

  func run(
    baseKey: String,
    operation: @escaping () async throws -> (ChatValue, String?)
  ) async throws -> (ChatValue, String?) {
    let reader = UUID()
    let (key, task, isOwner): (String, ChatReadTask<(ChatValue, String?)>, Bool) = lock.withLock {
      let key = "\(baseKey)|\(mutationVersion)"
      if let existing = tasks[key], existing.join(reader) { return (key, existing, false) }
      let created = ChatReadTask(Task { try await operation() }, reader: reader)
      tasks[key] = created
      return (key, created, true)
    }
    if isOwner {
      defer { lock.withLock { if tasks[key] === task { tasks.removeValue(forKey: key) } } }
      return try await task.value(for: reader)
    }
    return try await task.value(for: reader)
  }
}

import CryptoKit
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Thread-safe synchronous in-memory snapshot cache paired with `DevSnapshots`'s disk store.
/// Scoped by `(origin, userId, organizationId, teamId, path)` and fenced by a monotonic epoch.
private final class DevMemoryStore: @unchecked Sendable {
  struct Entry {
    let value: ChatValue
    let storedAt: TimeInterval
    let generation: String
    let etag: String?
  }

  private static let maxEntries = 24
  private static let maxMemoryBytes = 4 * 1024 * 1024
  private let lock = NSLock()
  private var entries: [String: Entry] = [:]
  private var entryBytes: [String: Int] = [:]
  private var totalMemoryBytes = 0
  private var order: [String] = []
  private var savedDigests: [String: String] = [:]
  private var lastMutation: [String: TimeInterval] = [:]
  private var epoch: UInt64 = 1

  init() {
    #if canImport(UIKit)
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.clearMemoryOnly() }
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.clearMemoryOnly() }
    #endif
  }

  func currentEpoch() -> UInt64 { lock.withLock { epoch } }

  func get(_ key: String) -> Entry? { lock.withLock { entries[key] } }

  func fresh(_ key: String, generation: String, window: TimeInterval, now: TimeInterval) -> ChatValue? {
    let externalMutation = ChatReadCache.shared.lastMutationTime(generation: generation)
    return lock.withLock {
      guard let entry = entries[key], !generation.isEmpty, entry.generation == generation else { return nil }
      if let mutated = lastMutation[generation], mutated >= entry.storedAt { return nil }
      if let externalMutation, externalMutation >= entry.storedAt { return nil }
      let age = now - entry.storedAt
      return age >= 0 && age < window ? entry.value : nil
    }
  }

  func put(_ key: String, entry: Entry, expectedEpoch: UInt64?) -> Bool {
    let cost = entry.value.estimatedMemoryBytes
    return lock.withLock {
      if let expectedEpoch, epoch != expectedEpoch { return false }
      if let prior = entryBytes[key] { totalMemoryBytes = max(0, totalMemoryBytes - prior) }
      if cost > Self.maxMemoryBytes {
        entries.removeValue(forKey: key)
        entryBytes.removeValue(forKey: key)
        order.removeAll { $0 == key }
        return true
      }
      entries[key] = entry
      entryBytes[key] = cost
      totalMemoryBytes += cost
      order.removeAll { $0 == key }
      order.append(key)
      while order.count > Self.maxEntries || (totalMemoryBytes > Self.maxMemoryBytes && order.count > 1) {
        let evicted = order.removeFirst()
        entries.removeValue(forKey: evicted)
        if let removed = entryBytes.removeValue(forKey: evicted) {
          totalMemoryBytes = max(0, totalMemoryBytes - removed)
        }
        savedDigests.removeValue(forKey: evicted)
      }
      return true
    }
  }

  func savedDigest(_ key: String) -> String? { lock.withLock { savedDigests[key] } }

  func setSavedDigest(_ key: String, digest: String, expectedEpoch: UInt64) {
    lock.withLock {
      guard epoch == expectedEpoch else { return }
      savedDigests[key] = digest
    }
  }

  func noteMutation(_ generation: String, now: TimeInterval) {
    guard !generation.isEmpty else { return }
    lock.withLock { lastMutation[generation] = now }
  }

  func remove(_ key: String) {
    lock.withLock {
      epoch &+= 1
      entries.removeValue(forKey: key)
      if let removed = entryBytes.removeValue(forKey: key) { totalMemoryBytes = max(0, totalMemoryBytes - removed) }
      order.removeAll { $0 == key }
      savedDigests.removeValue(forKey: key)
    }
  }

  func clearMemoryOnly() {
    lock.withLock {
      epoch &+= 1
      entries.removeAll(keepingCapacity: false)
      entryBytes.removeAll(keepingCapacity: false)
      totalMemoryBytes = 0
      order.removeAll(keepingCapacity: false)
      savedDigests.removeAll(keepingCapacity: false)
    }
  }

  func clear() {
    lock.withLock {
      epoch &+= 1
      entries.removeAll(keepingCapacity: false)
      entryBytes.removeAll(keepingCapacity: false)
      totalMemoryBytes = 0
      order.removeAll(keepingCapacity: false)
      savedDigests.removeAll(keepingCapacity: false)
      lastMutation.removeAll(keepingCapacity: false)
    }
  }
}

/// One private, discardable record per read. A grant is required even to look up a snapshot.
/// A computer's T3 sessions stay readable while it is off, however long that is, as in T3 Code itself;
/// every other read is dropped after a day. The size and count limits cover both.
/// The per-document generation fences writes, but is deliberately not a persistent key.
actor DevSnapshots {
  static let shared = DevSnapshots()
  private let directory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("Dev-v1", isDirectory: true)
  private let manager = FileManager.default
  private let day: TimeInterval = 86_400
  private let maxBytes = 32 * 1024 * 1024
  private static let freshWindow: TimeInterval = 3.0
  private static let featuresFreshWindow: TimeInterval = 60.0
  private static let pruneInterval = 16
  private let memory = DevMemoryStore()

  private struct Record {
    let url: URL
    let modified: Date
    let bytes: Int
  }

  private var tickets: [String: UUID] = [:]
  private var inFlight: [String: ChatReadTask<ChatValue>] = [:]
  private var writesSincePrune = 0

  private nonisolated static func key(_ api: ChatAPI, _ path: String) -> String {
    [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, path].joined(separator: "\u{1f}")
  }

  private nonisolated static func freshWindowFor(_ path: String) -> TimeInterval {
    path == "/api/v1/executors/dev/features" ? featuresFreshWindow : freshWindow
  }

  private func file(_ api: ChatAPI, _ path: String) -> URL {
    let identity = [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, path]
    let data = (try? JSONEncoder().encode(identity)) ?? Data()
    let name = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    return directory.appendingPathComponent(path.contains("/t3-sessions") ? name + "." + Self.kept : name)
  }

  private static let kept = "t3"
  private func expired(_ url: URL, _ modified: Date) -> Bool {
    url.pathExtension != Self.kept && !(0..<day).contains(-modified.timeIntervalSinceNow)
  }

  /// Synchronously returns an in-memory snapshot (or `ChatReadCache` hit) so views paint with zero spinner flash.
  nonisolated func cachedSync(_ api: ChatAPI, _ path: String) -> ChatValue? {
    guard api.isActive, api.allowsDeltaCache else { return nil }
    if let hit = memory.get(Self.key(api, path)) { return hit.value }
    if ChatReadCache.isCacheable(path: path), let cached = api.cachedGet(path) { return cached }
    return nil
  }

  nonisolated func noteMutation(_ api: ChatAPI) {
    memory.noteMutation(api.generation, now: Date().timeIntervalSinceReferenceDate)
  }

  nonisolated func prefetch(_ api: ChatAPI, _ path: String) {
    guard api.isActive else { return }
    let cacheKey = Self.key(api, path)
    let now = Date().timeIntervalSinceReferenceDate
    if memory.fresh(cacheKey, generation: api.generation, window: Self.freshWindowFor(path), now: now) != nil {
      return
    }
    Task(priority: .utility) { _ = try? await self.fetch(api, path, forceNetwork: false) }
  }

  nonisolated func clearMemory() {
    memory.clearMemoryOnly()
  }

  func clear() {
    memory.clear()
    tickets.removeAll()
    for (_, task) in inFlight { task.cancel() }
    inFlight.removeAll()
    try? manager.removeItem(at: directory)
  }

  func read(_ api: ChatAPI, _ path: String) -> ChatValue? {
    guard api.isActive, api.allowsDeltaCache, !Task.isCancelled else { return nil }
    let cacheKey = Self.key(api, path)
    if let hit = memory.get(cacheKey) { return hit.value }
    let startEpoch = memory.currentEpoch()
    let url = file(api, path)
    guard let info = try? url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey]),
      let modified = info.contentModificationDate,
      !expired(url, modified), (info.fileSize ?? 0) <= maxBytes,
      let bytes = try? Data(contentsOf: url), let value = try? JSONDecoder().decode(ChatValue.self, from: bytes)
    else {
      try? manager.removeItem(at: url)
      return nil
    }
    _ = memory.put(
      cacheKey,
      entry: .init(value: value, storedAt: 0, generation: "", etag: nil),
      expectedEpoch: startEpoch
    )
    return value
  }

  private func scheduleSave(_ value: ChatValue, to url: URL, key: String, expectedEpoch: UInt64) {
    let shouldPrune: Bool
    writesSincePrune += 1
    if writesSincePrune >= Self.pruneInterval || writesSincePrune == 1 {
      writesSincePrune = 0
      shouldPrune = true
    } else {
      shouldPrune = false
    }
    let directory = self.directory
    let maxBytes = self.maxBytes
    let day = self.day
    let memory = self.memory
    Task.detached(priority: .utility) {
      guard memory.currentEpoch() == expectedEpoch else { return }
      do {
        let bytes = try JSONSerialization.data(withJSONObject: value.devDisplay.devJSON, options: [.sortedKeys])
        guard bytes.count <= maxBytes, memory.currentEpoch() == expectedEpoch else { return }
        let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        if memory.savedDigest(key) == digest { return }
        let fm = FileManager.default
        if memory.savedDigest(key) == nil, (try? Data(contentsOf: url)) == bytes {
          memory.setSavedDigest(key, digest: digest, expectedEpoch: expectedEpoch)
          return
        }
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        guard memory.currentEpoch() == expectedEpoch else { return }
        try bytes.write(to: url, options: [.atomic, .completeFileProtection])
        memory.setSavedDigest(key, digest: digest, expectedEpoch: expectedEpoch)
        guard shouldPrune else { return }
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
        let files = try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys))
        let records = files.compactMap { entry -> Record? in
          guard let info = try? entry.resourceValues(forKeys: keys), let date = info.contentModificationDate,
            let size = info.fileSize else { return nil }
          return Record(url: entry, modified: date, bytes: size)
        }.sorted { $0.modified > $1.modified }
        var total = 0
        for (index, record) in records.enumerated() {
          total += record.bytes
          let isExpired = record.url.pathExtension != DevSnapshots.kept
            && !(0..<day).contains(-record.modified.timeIntervalSinceNow)
          if total > maxBytes || index >= 128 || isExpired {
            try? fm.removeItem(at: record.url)
          }
        }
      } catch { /* A full disk or locked device cannot prevent a live read. */ }
    }
  }

  private func fetchConditionalT3List(
    _ api: ChatAPI, _ path: String, etag: String?, cachedValue: ChatValue?
  ) async throws -> (value: ChatValue, etag: String?, notModified: Bool) {
    var req = try api.buildRequest(path, "GET")
    if let etag, !etag.isEmpty, cachedValue != nil {
      req.setValue(etag, forHTTPHeaderField: "If-None-Match")
    }
    let (data, http) = try await api.executeDeltaPayload(
      for: req, allowNotModified: etag != nil && cachedValue != nil, requestBody: nil
    )
    let nextEtag = http.value(forHTTPHeaderField: "ETag") ?? etag
    if http.statusCode == 304, let cachedValue {
      return (cachedValue, nextEtag, true)
    }
    let decoded = try JSONDecoder().decode(ChatValue.self, from: data)["data"]
    return (decoded, nextEtag, false)
  }

  func fetch(
    _ api: ChatAPI, _ path: String, forceNetwork: Bool = true, request: (() async throws -> ChatValue)? = nil
  ) async throws -> ChatValue {
    guard api.isActive, !Task.isCancelled else { throw CancellationError() }
    let cacheKey = Self.key(api, path)
    let now = Date().timeIntervalSinceReferenceDate
    if !forceNetwork, api.allowsDeltaCache,
      let fresh = memory.fresh(cacheKey, generation: api.generation, window: Self.freshWindowFor(path), now: now) {
      return fresh
    }
    let reader = UUID()
    let startEpoch = memory.currentEpoch()
    let requestKey = "\(cacheKey)\u{1f}\(api.instanceID)\u{1f}\(api.generation)\u{1f}\(startEpoch)"
    if request == nil, let existing = inFlight[requestKey], existing.join(reader) {
      return try await existing.value(for: reader)
    }
    let url = file(api, path)
    let ticket = UUID()
    tickets[url.path] = ticket
    let isT3List = request == nil && path.contains("/machines/t3-sessions")
    let priorEntry = memory.get(cacheKey)
    let task = Task<ChatValue, Error> {
      let value: ChatValue
      var responseEtag: String?
      var notModified = false
      if let request {
        value = try await request()
      } else if path.hasSuffix("/transcript") {
        let cursor = (priorEntry?.value ?? self.read(api, path))?["cursor"].count ?? 0
        value = try await api.get(path + "?after=" + String(cursor), forceNetwork: true)
      } else if DevSync.isSession(path) {
        // The computer sends its model catalogue only when it is not the one held here.
        let held = (priorEntry?.value ?? self.read(api, path)).map(DevSync.heldCatalog) ?? ""
        value = try await api.get(ClientsLink.api(path, ["catalog": held]), forceNetwork: true)
      } else if isT3List {
        let result = try await self.fetchConditionalT3List(
          api, path, etag: priorEntry?.etag, cachedValue: priorEntry?.value
        )
        value = result.value
        responseEtag = result.etag
        notModified = result.notModified
      } else {
        value = try await api.get(path, forceNetwork: forceNetwork)
      }
      try Task.checkCancellation()
      guard api.isActive else { throw CancellationError() }
      let prior = self.read(api, path) ?? priorEntry?.value
      let merged = notModified ? value : DevSync.refresh(prior, value, path: path)
      let finishedAt = Date().timeIntervalSinceReferenceDate
      if api.allowsDeltaCache {
        let stored = self.memory.put(
          cacheKey,
          entry: .init(value: merged, storedAt: finishedAt, generation: api.generation, etag: responseEtag),
          expectedEpoch: startEpoch
        )
        if stored, !notModified, self.tickets[url.path] == ticket {
          self.scheduleSave(merged, to: url, key: cacheKey, expectedEpoch: startEpoch)
        }
      }
      return merged
    }
    let shared = ChatReadTask(task, reader: reader)
    if request == nil { inFlight[requestKey] = shared }
    defer {
      if tickets[url.path] == ticket { tickets[url.path] = nil }
      if request == nil, inFlight[requestKey] === shared { inFlight[requestKey] = nil }
    }
    do {
      return try await shared.value(for: reader)
    } catch {
      if tickets[url.path] == ticket, api.isActive, let failure = error as? ChatFailure,
        let status = failure.status, [401, 403, 404, 410].contains(status) {
        withdraw(api, path: path, status: status)
      }
      throw error
    }
  }

  func withdraw(_ api: ChatAPI, path: String, status: Int) {
    guard api.isActive else { return }
    if status == 401 { clear(); return }
    var paths = [path]
    if let separator = path.range(of: "/view?conversation=") {
      paths.append(String(path[..<separator.lowerBound]) + "/transcript")
    }
    for address in paths {
      let url = file(api, address)
      try? manager.removeItem(at: url)
      memory.remove(Self.key(api, address))
      tickets[url.path] = nil
    }
  }

  func expand(_ api: ChatAPI, path: String, environment: ChatValue, row: ChatValue,
              cursor: String) async throws -> ChatValue {
    let id = row["sourceItemId"].text
    let address = cursor.isEmpty ? ClientsLink.api(path + "/items", ["itemId": id])
      : ClientsLink.api(path + "/history", ["view": "work", "throughEntryId": id, "cursor": cursor])
    let response = try await api.get(address)
    try Task.checkCancellation()
    guard api.isActive else { throw CancellationError() }
    if cursor.isEmpty && response["item"].id != id { throw URLError(.badServerResponse) }
    if api.allowsDeltaCache, let stored = read(api, path), stored["environmentId"] == environment {
      let updated = DevExpanded.apply(response, row: row, cursor: cursor, to: stored)
      let cacheKey = Self.key(api, path)
      let currentEpoch = memory.currentEpoch()
      _ = memory.put(
        cacheKey,
        entry: .init(value: updated, storedAt: Date().timeIntervalSinceReferenceDate,
                     generation: api.generation, etag: nil),
        expectedEpoch: currentEpoch
      )
      scheduleSave(updated, to: file(api, path), key: cacheKey, expectedEpoch: currentEpoch)
    }
    return response
  }

  func earlierLog(_ api: ChatAPI, path: String, cursor: String) async throws -> ChatValue {
    let page = try await api.get(ClientsLink.api(path, ["before": cursor]))
    try Task.checkCancellation()
    guard api.isActive else { throw CancellationError() }
    if api.allowsDeltaCache, let current = read(api, path), current["olderCursor"].text == cursor,
      current["session"].id == page["session"].id {
      let merged = current.devReplacing([
        "entries": DevSync.join(page["entries"].items, current["entries"].items), "olderCursor": page["olderCursor"]
      ])
      let cacheKey = Self.key(api, path)
      let currentEpoch = memory.currentEpoch()
      _ = memory.put(
        cacheKey,
        entry: .init(value: merged, storedAt: Date().timeIntervalSinceReferenceDate,
                     generation: api.generation, etag: nil),
        expectedEpoch: currentEpoch
      )
      scheduleSave(merged, to: file(api, path), key: cacheKey, expectedEpoch: currentEpoch)
    }
    return page
  }

  func earlier(_ api: ChatAPI, path: String, cursor: String, current: ChatValue) async throws -> ChatValue {
    let page = try await api.get(ClientsLink.api(path + "/history", ["cursor": cursor]))
    try Task.checkCancellation()
    guard api.isActive else { throw CancellationError() }
    let saved = read(api, path)
    if let saved, saved["environmentId"] != current["environmentId"] || saved["historyCursor"].text != cursor {
      throw CancellationError()
    }
    if api.allowsDeltaCache, let saved {
      let persisted = DevSync.prepend(page, to: saved)
      let cacheKey = Self.key(api, path)
      let currentEpoch = memory.currentEpoch()
      _ = memory.put(
        cacheKey,
        entry: .init(value: persisted, storedAt: Date().timeIntervalSinceReferenceDate,
                     generation: api.generation, etag: nil),
        expectedEpoch: currentEpoch
      )
      scheduleSave(persisted, to: file(api, path), key: cacheKey, expectedEpoch: currentEpoch)
    }
    return page
  }
}

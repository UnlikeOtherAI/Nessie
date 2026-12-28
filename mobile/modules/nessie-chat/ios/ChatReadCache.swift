import CryptoKit
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Team- and principal-scoped persistent + in-memory delta read cache for native iOS screens.
/// Strictly isolated per `(origin, userId, organizationId, teamId)` on disk and per `generation`
/// for short-window dedupe. Excludes admin, privacy-sensitive Finance, auth, Connected Mail,
/// secret/capability-token routes, Dev secret/cursor routes, and live streams.
final class ChatReadCache: @unchecked Sendable {
  static let shared = ChatReadCache()

  struct Record {
    let value: ChatValue
    let etag: String?
    let deltaBase: String?
    let contentHash: String?
    let syncAt: String?
    let storedAt: TimeInterval
    let generation: String
  }

  private struct Key: Hashable {
    let scope: String
    let requestKey: String
  }

  private static let maxMemoryEntries = 48
  private static let maxMemoryBytes = 4 * 1024 * 1024
  private static let freshWindow: TimeInterval = 3.0

  private let lock = NSLock()
  private let diskQueue = DispatchQueue(label: "works.nessie.chat.read-cache.disk", qos: .utility)
  let diskRoot: URL?
  private var entries: [Key: Record] = [:]
  private var entryBytes: [Key: Int] = [:]
  private var totalMemoryBytes = 0
  private var order: [Key] = []
  private var knownDiskMisses: Set<Key> = []
  private var lastMutation: [String: TimeInterval] = [:]
  private var epoch: UInt64 = 1
  /// Nil until the app's session names its teams.
  private var kept: Set<String>?

  init(diskDirectory: URL? = ChatReadCache.defaultDiskDirectory()) {
    self.diskRoot = diskDirectory
    #if canImport(UIKit)
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.clearMemory() }
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.clearMemory() }
    #endif
    diskQueue.async { [weak self] in self?.sweepExpiredDiskScopes() }
  }

  func currentEpoch() -> UInt64 { lock.withLock { epoch } }

  /// Every reader, writer and wipe spells a scope the same way.
  static func scope(origin: String, user: String, organization: String, team: String) -> String {
    [origin, user, organization, team].joined(separator: "|")
  }

  private static func defaultDiskDirectory() -> URL? {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("nessie-read-cache-v1", isDirectory: true)
  }

  static func isTableQuery(path: String, method: String) -> Bool {
    NativeDeltaPolicy.isTableQuery(path: path, method: method)
  }

  static func isReadOnlyPost(path: String, method: String) -> Bool {
    NativeDeltaPolicy.isReadOnlyPost(path: path, method: method)
  }

  static func isCacheable(path: String, method: String = "GET") -> Bool {
    NativeDeltaPolicy.isCacheable(path: path, method: method)
  }

  static func normalizePath(_ path: String) -> String {
    NativeDeltaPolicy.normalizePath(path)
  }

  static func makeRequestKey(path: String, method: String = "GET", body: [String: Any]? = nil) -> String? {
    let upper = method.uppercased()
    guard isCacheable(path: path, method: upper) else { return nil }
    let normalized = normalizePath(path)
    if upper == "GET" {
      return body == nil ? "GET|\(normalized)" : nil
    }
    let bodyHash = body.map { NativeDeltaCodec.sha256Hex(NativeDeltaCodec.canonicalJSON(foundationObject: $0)) } ?? ""
    return "\(upper)|\(normalized)|\(bodyHash)"
  }

  func record(scope: String, path: String, method: String = "GET", body: [String: Any]? = nil) -> Record? {
    guard !scope.isEmpty, let requestKey = Self.makeRequestKey(path: path, method: method, body: body) else {
      return nil
    }
    let key = Key(scope: scope, requestKey: requestKey)
    let lookup: (hit: Record?, epoch: UInt64?) = lock.withLock {
      if !holds(scope) { return (nil, nil) }
      if let hit = entries[key] { return (hit, nil) }
      if knownDiskMisses.contains(key) { return (nil, nil) }
      return (nil, epoch)
    }
    if let hit = lookup.hit { return hit }
    guard let startEpoch = lookup.epoch else { return nil }
    guard let loaded = diskQueue.sync(execute: { loadFromDisk(scope: scope, requestKey: requestKey) }) else {
      lock.withLock { if epoch == startEpoch { knownDiskMisses.insert(key) } }
      return nil
    }
    lock.withLock { if epoch == startEpoch { knownDiskMisses.remove(key); insertMemory(key: key, record: loaded) } }
    return loaded
  }

  func freshRecord(
    scope: String,
    generation: String,
    path: String,
    method: String = "GET",
    body: [String: Any]? = nil,
    now: TimeInterval = Date().timeIntervalSinceReferenceDate
  ) -> Record? {
    guard !scope.isEmpty, !generation.isEmpty,
      let requestKey = Self.makeRequestKey(path: path, method: method, body: body)
    else { return nil }
    let key = Key(scope: scope, requestKey: requestKey)
    return lock.withLock {
      guard let entry = entries[key], entry.generation == generation else { return nil }
      if let mutated = lastMutation[generation], mutated >= entry.storedAt { return nil }
      let age = now - entry.storedAt
      guard age >= 0 && age < Self.freshWindow else { return nil }
      return entry
    }
  }

  func store(
    scope: String, generation: String, path: String, method: String = "GET", body: [String: Any]? = nil,
    value: ChatValue, etag: String? = nil, deltaBase: String? = nil, contentHash: String? = nil,
    syncAt: String? = nil, now: TimeInterval = Date().timeIntervalSinceReferenceDate, expectedEpoch: UInt64? = nil
  ) {
    guard !scope.isEmpty, let requestKey = Self.makeRequestKey(path: path, method: method, body: body) else {
      return
    }
    let record = Record(
      value: value, etag: etag, deltaBase: deltaBase, contentHash: contentHash ?? NativeDeltaCodec.parseEtagHash(etag),
      syncAt: syncAt, storedAt: now, generation: generation
    )
    let key = Key(scope: scope, requestKey: requestKey)
    let writeEpoch: UInt64? = lock.withLock {
      if let expectedEpoch, epoch != expectedEpoch { return nil }
      if !holds(scope) { return nil }
      if let existing = entries[key], existing.storedAt > now { return nil }
      knownDiskMisses.remove(key)
      insertMemory(key: key, record: record)
      return epoch
    }
    guard let writeEpoch else { return }
    diskQueue.async { [weak self] in
      guard let self, self.lock.withLock({ self.epoch == writeEpoch }) else { return }
      self.saveToDisk(scope: scope, requestKey: requestKey, record: record)
    }
  }

  func touch(
    scope: String, generation: String, path: String, method: String = "GET", body: [String: Any]? = nil,
    deltaBase: String? = nil, syncAt: String? = nil, expectedEtag: String? = nil, expectedHash: String? = nil,
    now: TimeInterval = Date().timeIntervalSinceReferenceDate, expectedEpoch: UInt64? = nil
  ) -> ChatValue? {
    guard !scope.isEmpty, let requestKey = Self.makeRequestKey(path: path, method: method, body: body),
      let existing = record(scope: scope, path: path, method: method, body: body)
    else { return nil }
    if let expectedHash, let existingHash = existing.contentHash, expectedHash != existingHash { return existing.value }
    if let expectedEtag, let existingEtag = existing.etag, expectedEtag != existingEtag { return existing.value }
    let updated = Record(
      value: existing.value, etag: existing.etag, deltaBase: deltaBase ?? existing.deltaBase,
      contentHash: existing.contentHash, syncAt: syncAt ?? existing.syncAt, storedAt: now, generation: generation
    )
    let key = Key(scope: scope, requestKey: requestKey)
    let writeEpoch: UInt64? = lock.withLock {
      if let expectedEpoch, epoch != expectedEpoch { return nil }
      if !holds(scope) { return nil }
      insertMemory(key: key, record: updated)
      return epoch
    }
    if let writeEpoch {
      diskQueue.async { [weak self] in
        guard let self, self.lock.withLock({ self.epoch == writeEpoch }) else { return }
        self.saveToDisk(scope: scope, requestKey: requestKey, record: updated)
      }
    }
    return updated.value
  }

  func evict(scope: String, path: String, method: String = "GET", body: [String: Any]? = nil) {
    guard !scope.isEmpty, let requestKey = Self.makeRequestKey(path: path, method: method, body: body) else {
      return
    }
    let key = Key(scope: scope, requestKey: requestKey)
    lock.withLock {
      removeMemory(key: key)
      knownDiskMisses.insert(key)
    }
    diskQueue.async { [weak self] in
      if let file = self?.diskFileURL(scope: scope, requestKey: requestKey) {
        try? FileManager.default.removeItem(at: file)
      }
    }
  }

  func evictSubtree(scope: String, path: String, method: String = "GET", body: [String: Any]? = nil) {
    evict(scope: scope, path: path, method: method, body: body)
    guard !scope.isEmpty else { return }
    let prefixes = NativeDeltaPolicy.revocationSubtreePrefixes(path)
    guard !prefixes.isEmpty else { return }
    lock.withLock {
      epoch &+= 1
      entries = entries.filter { key, _ in
        guard key.scope == scope else { return true }
        return !prefixes.contains { key.requestKey.contains($0) }
      }
      rebuildMemoryBookkeeping()
      knownDiskMisses.removeAll()
    }
    diskQueue.async { [weak self] in
      self?.removeDiskMatching(scope: scope, substrings: prefixes)
    }
  }

  func noteMutation(generation: String, now: TimeInterval = Date().timeIntervalSinceReferenceDate) {
    guard !generation.isEmpty else { return }
    lock.withLock { lastMutation[generation] = now }
  }

  func lastMutationTime(generation: String) -> TimeInterval? {
    guard !generation.isEmpty else { return nil }
    return lock.withLock { lastMutation[generation] }
  }

  func retire(_ generation: String) {
    guard !generation.isEmpty else { return }
    lock.withLock {
      entries = entries.filter { $0.value.generation != generation && $0.key.scope != generation }
      rebuildMemoryBookkeeping()
      lastMutation.removeValue(forKey: generation)
    }
  }

  func retireScope(_ scope: String, generation: String = "") {
    guard !scope.isEmpty else { return }
    lock.withLock {
      epoch &+= 1
      entries = entries.filter { $0.key.scope != scope && (generation.isEmpty || $0.value.generation != generation) }
      rebuildMemoryBookkeeping()
      knownDiskMisses = knownDiskMisses.filter { $0.scope != scope }
      if !generation.isEmpty { lastMutation.removeValue(forKey: generation) }
    }
    diskQueue.sync {
      if let dir = scopeDirectory(scope: scope) { try? FileManager.default.removeItem(at: dir) }
    }
  }

  /// Reads of any other scope go from memory and disk, and none of them may come back.
  func keepOnly(_ scopes: Set<String>) {
    lock.withLock {
      kept = scopes
      epoch &+= 1
      entries = entries.filter { scopes.contains($0.key.scope) }
      rebuildMemoryBookkeeping()
      knownDiskMisses = knownDiskMisses.filter { scopes.contains($0.scope) }
    }
    let names = Set(scopes.map { NativeDeltaCodec.sha256Hex($0) })
    diskQueue.sync {
      guard let root = diskRoot,
        let held = try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
      else { return }
      for directory in held where !names.contains(directory.lastPathComponent) {
        try? FileManager.default.removeItem(at: directory)
      }
    }
  }

  /// Releases all in-memory records while preserving disk persistence and mutation fences.
  func clearMemory() {
    lock.withLock {
      epoch &+= 1
      entries.removeAll(keepingCapacity: false)
      entryBytes.removeAll(keepingCapacity: false)
      totalMemoryBytes = 0
      order.removeAll(keepingCapacity: false)
      knownDiskMisses.removeAll(keepingCapacity: false)
    }
  }

  func clear() {
    lock.withLock {
      epoch &+= 1
      entries.removeAll(keepingCapacity: false)
      entryBytes.removeAll(keepingCapacity: false)
      totalMemoryBytes = 0
      order.removeAll(keepingCapacity: false)
      knownDiskMisses.removeAll(keepingCapacity: false)
      lastMutation.removeAll(keepingCapacity: false)
    }
  }

  func clearAllDisk() {
    clear()
    diskQueue.sync {
      if let root = diskRoot {
        try? FileManager.default.removeItem(at: root)
      }
    }
  }

  /// Synchronizes pending async disk writes (for deterministic unit testing).
  func flushDiskForTesting() {
    diskQueue.sync {}
  }

  // MARK: - Backwards-compatible generation-scoped helpers

  func cachedPage(generation: String, path: String) -> ChatValue? {
    record(scope: generation, path: path)?.value
  }

  func cachedGet(generation: String, path: String) -> ChatValue? {
    cachedPage(generation: generation, path: path)?["data"]
  }

  func freshPage(
    generation: String,
    path: String,
    now: TimeInterval = Date().timeIntervalSinceReferenceDate
  ) -> ChatValue? {
    freshRecord(scope: generation, generation: generation, path: path, now: now)?.value
  }

  func store(
    generation: String, path: String, value: ChatValue,
    now: TimeInterval = Date().timeIntervalSinceReferenceDate
  ) {
    store(scope: generation, generation: generation, path: path, value: value, now: now)
  }

  func evict(generation: String, path: String) {
    evict(scope: generation, path: path)
  }

  // MARK: - Private helpers

  /// Asked with the lock held.
  private func holds(_ scope: String) -> Bool { kept?.contains(scope) ?? true }

  private func removeMemory(key: Key) {
    entries.removeValue(forKey: key)
    if let removed = entryBytes.removeValue(forKey: key) { totalMemoryBytes = max(0, totalMemoryBytes - removed) }
    order.removeAll { $0 == key }
  }

  private func rebuildMemoryBookkeeping() {
    order.removeAll { entries[$0] == nil }
    entryBytes = entryBytes.filter { entries[$0.key] != nil }
    totalMemoryBytes = entryBytes.values.reduce(0, +)
  }

  private func insertMemory(key: Key, record: Record) {
    let cost = record.value.estimatedMemoryBytes
    if let prior = entryBytes[key] { totalMemoryBytes = max(0, totalMemoryBytes - prior) }
    if cost > Self.maxMemoryBytes {
      entries.removeValue(forKey: key)
      entryBytes.removeValue(forKey: key)
      order.removeAll { $0 == key }
      return
    }
    entries[key] = record
    entryBytes[key] = cost
    totalMemoryBytes += cost
    order.removeAll { $0 == key }
    order.append(key)
    while order.count > Self.maxMemoryEntries || (totalMemoryBytes > Self.maxMemoryBytes && order.count > 1) {
      let evicted = order.removeFirst()
      entries.removeValue(forKey: evicted)
      if let removed = entryBytes.removeValue(forKey: evicted) {
        totalMemoryBytes = max(0, totalMemoryBytes - removed)
      }
    }
  }
}

/// A shared request stays alive until its last reader leaves.
final class ChatReadTask<Value: Sendable>: @unchecked Sendable {
  private let lock = NSLock()
  private let task: Task<Value, Error>
  private var readers: Set<UUID>

  init(_ task: Task<Value, Error>, reader: UUID) {
    self.task = task
    readers = [reader]
  }

  func join(_ reader: UUID) -> Bool {
    lock.withLock {
      guard !readers.isEmpty, !task.isCancelled else { return false }
      readers.insert(reader)
      return true
    }
  }

  func cancel() { task.cancel() }

  func value(for reader: UUID) async throws -> Value {
    let value = try await withTaskCancellationHandler {
      defer { leave(reader) }
      return try await task.value
    } onCancel: {
      self.leave(reader)
    }
    try Task.checkCancellation()
    return value
  }

  private func leave(_ reader: UUID) {
    let lastReader = lock.withLock { readers.remove(reader) != nil && readers.isEmpty }
    if lastReader { task.cancel() }
  }
}

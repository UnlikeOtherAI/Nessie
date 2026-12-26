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

  private struct DiskEnvelope: Codable {
    let version: Int
    let requestKey: String?
    let etag: String?
    let deltaBase: String?
    let contentHash: String?
    let syncAt: String?
    let storedAtEpoch: TimeInterval
    let json: String
  }

  private static let diskVersion = 1
  private static let maxMemoryEntries = 300
  private static let maxDiskEntriesPerScope = 500
  private static let maxDiskBytesPerScope = 64 * 1024 * 1024
  private static let maxDiskAge: TimeInterval = 7 * 24 * 60 * 60
  private static let freshWindow: TimeInterval = 3.0

  private let lock = NSLock()
  private let diskQueue = DispatchQueue(label: "works.nessie.chat.read-cache.disk", qos: .utility)
  private let diskRoot: URL?
  private var entries: [Key: Record] = [:]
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
    ) { [weak self] _ in self?.clear() }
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
      entries.removeValue(forKey: key)
      order.removeAll { $0 == key }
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
      order.removeAll { entries[$0] == nil }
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
      order.removeAll { key in entries[key] == nil }
      lastMutation.removeValue(forKey: generation)
    }
  }

  func retireScope(_ scope: String, generation: String = "") {
    guard !scope.isEmpty else { return }
    lock.withLock {
      epoch &+= 1
      entries = entries.filter { $0.key.scope != scope && (generation.isEmpty || $0.value.generation != generation) }
      order.removeAll { key in entries[key] == nil }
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
      order.removeAll { entries[$0] == nil }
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

  func clear() {
    lock.withLock {
      epoch &+= 1
      entries.removeAll()
      order.removeAll()
      knownDiskMisses.removeAll()
      lastMutation.removeAll()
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

  private func insertMemory(key: Key, record: Record) {
    entries[key] = record
    order.removeAll { $0 == key }
    order.append(key)
    while order.count > Self.maxMemoryEntries {
      let evicted = order.removeFirst()
      entries.removeValue(forKey: evicted)
    }
  }

  private func scopeDirectory(scope: String) -> URL? {
    guard let root = diskRoot else { return nil }
    return root.appendingPathComponent(NativeDeltaCodec.sha256Hex(scope), isDirectory: true)
  }

  private func diskFileURL(scope: String, requestKey: String) -> URL? {
    scopeDirectory(scope: scope)?.appendingPathComponent(NativeDeltaCodec.sha256Hex(requestKey) + ".json")
  }

  private func loadFromDisk(scope: String, requestKey: String) -> Record? {
    guard let file = diskFileURL(scope: scope, requestKey: requestKey), let data = try? Data(contentsOf: file) else {
      return nil
    }
    guard let envelope = try? JSONDecoder().decode(DiskEnvelope.self, from: data),
      envelope.version == Self.diskVersion
    else {
      try? FileManager.default.removeItem(at: file)
      return nil
    }
    let nowEpoch = Date().timeIntervalSince1970
    if nowEpoch - envelope.storedAtEpoch > Self.maxDiskAge || envelope.storedAtEpoch > nowEpoch + 300 {
      try? FileManager.default.removeItem(at: file)
      return nil
    }
    guard let decoded = ChatValue.decodeJSON(Data(envelope.json.utf8)) else {
      try? FileManager.default.removeItem(at: file)
      return nil
    }
    return Record(
      value: decoded, etag: envelope.etag, deltaBase: envelope.deltaBase,
      contentHash: envelope.contentHash, syncAt: envelope.syncAt, storedAt: 0, generation: ""
    )
  }

  private func saveToDisk(scope: String, requestKey: String, record: Record) {
    guard let dir = scopeDirectory(scope: scope),
      let file = diskFileURL(scope: scope, requestKey: requestKey)
    else { return }
    let canonical = NativeDeltaCodec.canonicalJSON(record.value)
    if canonical.utf8.count > 2 * 1024 * 1024 {
      try? FileManager.default.removeItem(at: file)
      return
    }
    let envelope = DiskEnvelope(
      version: Self.diskVersion,
      requestKey: requestKey,
      etag: record.etag,
      deltaBase: record.deltaBase,
      contentHash: record.contentHash ?? NativeDeltaCodec.sha256Hex(canonical),
      syncAt: record.syncAt,
      storedAtEpoch: Date().timeIntervalSince1970,
      json: canonical
    )
    guard let encoded = try? JSONEncoder().encode(envelope) else { return }
    let fm = FileManager.default
    do {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      var mutableDir = dir
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? mutableDir.setResourceValues(values)
      var options: Data.WritingOptions = [.atomic]
      #if os(iOS)
      options.insert(.completeFileProtectionUntilFirstUserAuthentication)
      #endif
      try encoded.write(to: file, options: options)
      pruneScopeDirectoryIfNeeded(dir)
    } catch {
      return
    }
  }

  private func removeDiskMatching(scope: String, substrings: [String]) {
    guard let dir = scopeDirectory(scope: scope),
      let urls = try? FileManager.default.contentsOfDirectory(
        at: dir, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]
      )
    else { return }
    for url in urls {
      guard let data = try? Data(contentsOf: url),
        let env = try? JSONDecoder().decode(DiskEnvelope.self, from: data),
        let reqKey = env.requestKey
      else { continue }
      if substrings.contains(where: { reqKey.contains($0) }) {
        try? FileManager.default.removeItem(at: url)
      }
    }
  }

  private func pruneScopeDirectoryIfNeeded(_ dir: URL) {
    let fm = FileManager.default
    guard let urls = try? fm.contentsOfDirectory(
      at: dir, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey],
      options: [.skipsHiddenFiles]
    ) else { return }
    var totalBytes = 0
    var items: [(url: URL, date: Date, size: Int)] = []
    for url in urls {
      let values = try? url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
      let size = values?.fileSize ?? 0
      totalBytes += size
      items.append((url, values?.contentModificationDate ?? .distantPast, size))
    }
    guard items.count > Self.maxDiskEntriesPerScope || totalBytes > Self.maxDiskBytesPerScope else {
      return
    }
    items.sort { $0.date < $1.date }
    var remainingCount = items.count
    var remainingBytes = totalBytes
    for item in items where remainingCount > Self.maxDiskEntriesPerScope || remainingBytes > Self.maxDiskBytesPerScope {
      if (try? fm.removeItem(at: item.url)) != nil {
        remainingCount -= 1
        remainingBytes -= item.size
      }
    }
  }

  private func sweepExpiredDiskScopes() {
    guard let root = diskRoot else { return }
    let fm = FileManager.default
    guard let scopes = try? fm.contentsOfDirectory(
      at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]
    ) else { return }
    let cutoff = Date().addingTimeInterval(-Self.maxDiskAge)
    for dir in scopes {
      guard let files = try? fm.contentsOfDirectory(
        at: dir, includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles]
      ) else { continue }
      var remaining = 0
      for file in files {
        let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        if let modified, modified < cutoff { try? fm.removeItem(at: file) } else { remaining += 1 }
      }
      if remaining == 0 { try? fm.removeItem(at: dir) }
    }
  }
}

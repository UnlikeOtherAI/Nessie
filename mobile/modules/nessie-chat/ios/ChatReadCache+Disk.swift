import Foundation

/// Disk persistence, pruning, and expiry sweep for `ChatReadCache`.
extension ChatReadCache {
  struct DiskEnvelope: Codable {
    let version: Int
    let requestKey: String?
    let etag: String?
    let deltaBase: String?
    let contentHash: String?
    let syncAt: String?
    let storedAtEpoch: TimeInterval
    let json: String
  }

  static let diskVersion = 1
  static let maxDiskEntriesPerScope = 500
  static let maxDiskBytesPerScope = 64 * 1024 * 1024
  static let maxDiskAge: TimeInterval = 7 * 24 * 60 * 60

  func scopeDirectory(scope: String) -> URL? {
    guard let root = diskRoot else { return nil }
    return root.appendingPathComponent(NativeDeltaCodec.sha256Hex(scope), isDirectory: true)
  }

  func diskFileURL(scope: String, requestKey: String) -> URL? {
    scopeDirectory(scope: scope)?.appendingPathComponent(NativeDeltaCodec.sha256Hex(requestKey) + ".json")
  }

  func loadFromDisk(scope: String, requestKey: String) -> Record? {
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

  func saveToDisk(scope: String, requestKey: String, record: Record) {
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

  func removeDiskMatching(scope: String, substrings: [String]) {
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

  func pruneScopeDirectoryIfNeeded(_ dir: URL) {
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

  func sweepExpiredDiskScopes() {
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

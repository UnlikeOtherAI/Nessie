import CryptoKit
import Foundation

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
  private struct Record {
    let url: URL
    let modified: Date
    let bytes: Int
  }
  private var tickets: [String: UUID] = [:]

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

  func clear() {
    tickets.removeAll()
    try? manager.removeItem(at: directory)
  }

  func read(_ api: ChatAPI, _ path: String) -> ChatValue? {
    guard api.isActive, api.allowsDeltaCache, !Task.isCancelled else { return nil }
    let url = file(api, path)
    guard let info = try? url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey]),
      let modified = info.contentModificationDate,
      !expired(url, modified), (info.fileSize ?? 0) <= maxBytes,
      let bytes = try? Data(contentsOf: url), let value = try? JSONDecoder().decode(ChatValue.self, from: bytes)
    else {
      try? manager.removeItem(at: url)
      return nil
    }
    return value
  }

  private func save(_ value: ChatValue, to url: URL) {
    do {
      let bytes = try JSONSerialization.data(withJSONObject: value.devDisplay.devJSON, options: [.sortedKeys])
      guard bytes.count <= maxBytes else { return }
      if (try? Data(contentsOf: url)) == bytes { return }
      try manager.createDirectory(at: directory, withIntermediateDirectories: true)
      try bytes.write(to: url, options: [.atomic, .completeFileProtection])
      let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
      let files = try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys))
      let records = files.compactMap { entry -> Record? in
        guard let info = try? entry.resourceValues(forKeys: keys), let date = info.contentModificationDate,
          let size = info.fileSize else { return nil }
        return Record(url: entry, modified: date, bytes: size)
      }.sorted { $0.modified > $1.modified }
      var total = 0
      for (index, record) in records.enumerated() {
        total += record.bytes
        if total > maxBytes || index >= 128 || expired(record.url, record.modified) {
          try? manager.removeItem(at: record.url)
        }
      }
    } catch { /* A full disk or locked device cannot prevent a live read. */ }
  }

  func fetch(_ api: ChatAPI, _ path: String, request: (() async throws -> ChatValue)? = nil) async throws -> ChatValue {
    guard api.isActive, !Task.isCancelled else { throw CancellationError() }
    let url = file(api, path)
    let ticket = UUID()
    tickets[url.path] = ticket
    defer { if tickets[url.path] == ticket { tickets[url.path] = nil } }
    do {
      let value: ChatValue
      if let request { value = try await request() } else if path.hasSuffix("/transcript") {
        let cursor = read(api, path)?["cursor"].count ?? 0
        value = try await api.get(path + "?after=" + String(cursor), forceNetwork: true)
      } else { value = try await api.get(path, forceNetwork: true) }
      try Task.checkCancellation()
      guard api.isActive else { throw CancellationError() }
      let merged = DevSync.refresh(read(api, path), value, path: path)
      if api.allowsDeltaCache, tickets[url.path] == ticket { save(merged, to: url) }
      return merged
    } catch {
      if api.isActive, let failure = error as? ChatFailure,
        let status = failure.status, [401, 403, 404, 410].contains(status) {
        if status == 401 { clear() } else {
          if let separator = path.range(of: "/view?conversation=") {
            let sibling = file(api, String(path[..<separator.lowerBound]) + "/transcript")
            try? manager.removeItem(at: sibling)
            tickets[sibling.path] = nil
          }
          try? manager.removeItem(at: url)
          tickets[url.path] = nil
        }
      }
      throw error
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
      save(DevExpanded.apply(response, row: row, cursor: cursor, to: stored), to: file(api, path))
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
      save(merged, to: file(api, path))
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
    let merged = DevSync.prepend(page, to: current)
    if api.allowsDeltaCache { save(DevSync.prepend(page, to: saved ?? current), to: file(api, path)) }
    return merged
  }
}

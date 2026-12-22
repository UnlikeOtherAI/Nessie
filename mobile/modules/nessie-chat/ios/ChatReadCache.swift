import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Generation-scoped in-memory stale-while-revalidate read cache for native iOS screens.
/// Strictly isolated per team content generation, excluded from privacy-sensitive Finance
/// endpoints, and cleared immediately on scope retirement, sign-out, 401, or memory pressure.
final class ChatReadCache: @unchecked Sendable {
  static let shared = ChatReadCache()

  private struct Key: Hashable {
    let generation: String
    let path: String
  }

  private struct Entry {
    let value: ChatValue
    let storedAt: TimeInterval
  }

  private static let maxEntries = 200
  private static let freshWindow: TimeInterval = 3.0

  private let lock = NSLock()
  private var entries: [Key: Entry] = [:]
  private var order: [Key] = []
  private var lastMutation: [String: TimeInterval] = [:]

  init() {
    #if canImport(UIKit)
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { [weak self] _ in
      self?.clear()
    }
    #endif
  }

  static func isCacheable(path: String) -> Bool {
    guard path.hasPrefix("/api/") else { return false }
    let clean = String(path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
    if clean.hasPrefix("/api/v1/finance/") || clean == "/api/v1/finance" { return false }
    if clean == "/api/auth/refresh" || clean.hasSuffix("/stream") || clean.hasSuffix("/events") { return false }
    return true
  }

  func cachedPage(generation: String, path: String) -> ChatValue? {
    guard !generation.isEmpty, Self.isCacheable(path: path) else { return nil }
    let key = Key(generation: generation, path: path)
    return lock.withLock { entries[key]?.value }
  }

  func cachedGet(generation: String, path: String) -> ChatValue? {
    cachedPage(generation: generation, path: path)?["data"]
  }

  func freshPage(
    generation: String,
    path: String,
    now: TimeInterval = Date().timeIntervalSinceReferenceDate
  ) -> ChatValue? {
    guard !generation.isEmpty, Self.isCacheable(path: path) else { return nil }
    let key = Key(generation: generation, path: path)
    return lock.withLock {
      guard let entry = entries[key] else { return nil }
      if let mutated = lastMutation[generation], mutated >= entry.storedAt { return nil }
      let age = now - entry.storedAt
      guard age >= 0 && age < Self.freshWindow else { return nil }
      return entry.value
    }
  }

  func store(
    generation: String, path: String, value: ChatValue,
    now: TimeInterval = Date().timeIntervalSinceReferenceDate
  ) {
    guard !generation.isEmpty, Self.isCacheable(path: path) else { return }
    let key = Key(generation: generation, path: path)
    lock.withLock {
      entries[key] = Entry(value: value, storedAt: now)
      order.removeAll { $0 == key }
      order.append(key)
      while order.count > Self.maxEntries {
        let evicted = order.removeFirst()
        entries.removeValue(forKey: evicted)
      }
    }
  }

  func evict(generation: String, path: String) {
    guard !generation.isEmpty else { return }
    let key = Key(generation: generation, path: path)
    lock.withLock {
      entries.removeValue(forKey: key)
      order.removeAll { $0 == key }
    }
  }

  func noteMutation(generation: String, now: TimeInterval = Date().timeIntervalSinceReferenceDate) {
    guard !generation.isEmpty else { return }
    lock.withLock { lastMutation[generation] = now }
  }

  func retire(_ generation: String) {
    guard !generation.isEmpty else { return }
    lock.withLock {
      entries = entries.filter { $0.key.generation != generation }
      order.removeAll { $0.generation == generation }
      lastMutation.removeValue(forKey: generation)
    }
  }

  func clear() {
    lock.withLock {
      entries.removeAll()
      order.removeAll()
      lastMutation.removeAll()
    }
  }
}

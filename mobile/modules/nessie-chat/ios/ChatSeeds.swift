import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// What the app already knows about a team's conversations, kept in memory so a
/// screen opens with its name, its controls and its last messages in place and
/// refreshes afterwards. One entry per admitted team content generation; the
/// generation's retirement clears it with everything else from that sign-in.
final class ChatSeeds: @unchecked Sendable {
  static let shared = ChatSeeds()
  private let lock = NSLock()

  private struct Entry {
    var directory: ChatDirectory?
    var favorites: [ChatValue] = []
    var transcripts: [String: ChatTranscriptPage] = [:]
    var composerHeights: [String: CGFloat] = [:]
    var recent: [String] = []
    var selected: [String: String] = [:]
    var arrivals: [ConversationMove.Arrival: ConversationMove.Kept] = [:]
    var adminViewer: AdminViewer?
  }

  private var entries: [String: Entry] = [:]
  private static let rememberedTranscripts = 6

  init() {
    #if canImport(UIKit)
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.clear() }
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.clear() }
    #endif
  }

  private func read<Value>(_ body: ([String: Entry]) -> Value) -> Value {
    lock.lock()
    defer { lock.unlock() }
    return body(entries)
  }

  private func write(_ generation: String, _ body: (inout Entry) -> Void) {
    lock.lock()
    defer { lock.unlock() }
    body(&entries[generation, default: Entry()])
  }

  func directory(_ generation: String) -> ChatDirectory? { read { $0[generation]?.directory } }
  func favorites(_ generation: String) -> [ChatValue] { read { $0[generation]?.favorites ?? [] } }
  func remember(_ directory: ChatDirectory, generation: String) { write(generation) { $0.directory = directory } }
  func remember(favorites: [ChatValue], generation: String) { write(generation) { $0.favorites = favorites } }

  func adminViewer(_ generation: String) -> AdminViewer? { read { $0[generation]?.adminViewer } }
  func remember(_ viewer: AdminViewer, generation: String) { write(generation) { $0.adminViewer = viewer } }

  private func key(_ thread: String, _ root: String?) -> String { thread + "/" + (root ?? "") }

  func transcript(_ generation: String, thread: String, root: String?) -> ChatTranscriptPage? {
    let id = key(thread, root)
    return read { $0[generation]?.transcripts[id] }
  }

  /// Keep short transcripts at the same bottom anchor while the posting gate is rechecked.
  func composerHeight(_ generation: String, thread: String, root: String?) -> CGFloat {
    let id = key(thread, root)
    return read { $0[generation]?.composerHeights[id] ?? 0 }
  }

  func rememberComposerHeight(_ height: CGFloat, generation: String, thread: String, root: String?) {
    let id = key(thread, root)
    lock.withLock {
      guard entries[generation]?.transcripts[id] != nil else { return }
      entries[generation]?.composerHeights[id] = height
    }
  }

  func forgetTranscript(_ generation: String, thread: String, root: String?) {
    let id = key(thread, root)
    write(generation) { entry in
      entry.transcripts.removeValue(forKey: id)
      entry.composerHeights.removeValue(forKey: id)
      entry.recent.removeAll { $0 == id }
    }
  }

  func remember(_ page: ChatTranscriptPage, generation: String) {
    let id = key(page.thread, page.root)
    write(generation) { entry in
      entry.transcripts[id] = page
      entry.recent.removeAll { $0 == id }
      entry.recent.append(id)
      while entry.recent.count > Self.rememberedTranscripts {
        let oldest = entry.recent.removeFirst()
        entry.transcripts.removeValue(forKey: oldest)
        entry.composerHeights.removeValue(forKey: oldest)
      }
    }
  }

  func select(_ thread: String, in channel: String, generation: String) {
    write(generation) { $0.selected[channel] = thread }
  }

  func selected(_ generation: String, in channel: String) -> String? { read { $0[generation]?.selected[channel] } }

  func carry(_ kept: ConversationMove.Kept, to arrival: ConversationMove.Arrival) {
    write(arrival.generation) { $0.arrivals[arrival] = kept }
  }

  func take(_ arrival: ConversationMove.Arrival) -> ConversationMove.Kept? {
    lock.lock()
    defer { lock.unlock() }
    return entries[arrival.generation]?.arrivals.removeValue(forKey: arrival)
  }

  func clear(_ generation: String? = nil) {
    lock.lock()
    defer { lock.unlock() }
    if let generation { entries.removeValue(forKey: generation) } else { entries = [:] }
  }
}

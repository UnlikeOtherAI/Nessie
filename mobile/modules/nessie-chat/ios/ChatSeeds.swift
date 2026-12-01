import Foundation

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
    var recent: [String] = []
  }

  private var entries: [String: Entry] = [:]
  private static let rememberedTranscripts = 24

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

  private func key(_ thread: String, _ root: String?) -> String { thread + "/" + (root ?? "") }

  func transcript(_ generation: String, thread: String, root: String?) -> ChatTranscriptPage? {
    let id = key(thread, root)
    return read { $0[generation]?.transcripts[id] }
  }

  func remember(_ page: ChatTranscriptPage, generation: String) {
    let id = key(page.thread, page.root)
    write(generation) { entry in
      entry.transcripts[id] = page
      entry.recent.removeAll { $0 == id }
      entry.recent.append(id)
      while entry.recent.count > Self.rememberedTranscripts {
        entry.transcripts.removeValue(forKey: entry.recent.removeFirst())
      }
    }
  }

  /// The name a conversation is opened under before anything has loaded.
  func title(_ generation: String, path: String) -> String? {
    guard let directory = directory(generation) else { return nil }
    let identity = ChatPageIdentity(path: path, directory: directory)
    return identity.channel == nil && !["/threads", "/unread-messages"].contains(path) ? nil : identity.title
  }

  func clear(_ generation: String? = nil) {
    lock.lock()
    defer { lock.unlock() }
    if let generation { entries.removeValue(forKey: generation) } else { entries = [:] }
  }
}

extension ChatDirectory {
  /// The Channels home has already read what a conversation's page starts from.
  init(home: ChannelsHomeData) {
    var agents = home.agents
    let assistant = home.assistant["agent"]
    if !assistant.id.isEmpty && !agents.contains(where: { $0.id == assistant.id }) { agents.append(assistant) }
    self.init(me: home.me, channels: home.channels, agents: agents, assistant: home.assistant,
      mentions: ChatMentions(people: home.users, agents: agents))
  }
}

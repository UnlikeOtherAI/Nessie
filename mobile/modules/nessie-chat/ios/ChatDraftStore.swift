import Foundation

/// A file already uploaded for a draft. A restored draft needs only its id; the bytes live on the server.
struct ChatDraftFile: Codable, Hashable, Identifiable {
  let id: String
  let filename: String
  var sizeBytes: Int?
}

/// What a message to the designer is about, by the web's rules (`DesignConversation.tsx`): one wireframe or HTML
/// file, and the person's word that what the designer saves is shared with everyone who can open it.
struct DocsDesignContext: Codable, Equatable {
  let pageId: String
  /// The page of the wireframe on screen when the person turned to ask. An HTML file is one file and has none.
  var path: String?
  let isWireframe: Bool

  var body: [String: Any] {
    var body: [String: Any] = ["pageId": pageId, "shareEdits": true]
    if !isWireframe { body["kind"] = "html" } else if let path { body["path"] = path }
    return body
  }
}

/// The exact request of a send whose outcome is not known, kept so that a retry is the same request: the same
/// key, the same words, the same files and the same audience. A retry never composes a second message.
struct ChatSendAttempt: Codable, Equatable {
  struct DirectCopy: Codable, Equatable {
    let userId: String
    let clientMessageId: String
  }
  /// A Personal Assistant is addressed by the agent and the person it answers for together; a name is not an
  /// address, and two people's assistants can share one.
  struct Presence: Codable, Equatable {
    let agentId: String
    let principalUserId: String
  }
  let clientMessageId: String
  let content: String
  var attachmentIds: [String]
  var agentIds: [String]
  var rootMessageId: String?
  var alsoSendToChannel: Bool
  var channelMentionUserIds: [String]?
  var directCopies: [DirectCopy]
  var sourcePosted: Bool
  var explicitGoalIntent: Bool
  var requiresConfirmation: Bool
  var kelpieDeviceId: String?
  var nativeBrowserClientId: String?
  // The fields below were added after attempts were first stored; every one is optional so an attempt written
  // by an earlier build still reads.
  var presenceMentions: [Presence]?
  /// Set, and written to the device, before the first request leaves. An attempt without it provably never
  /// reached the server, so a refusal of its first request is final; with it, a refusal is not.
  var requested: Bool?
  /// The conversation created or reused for an opening home send, so a retry targets that same thread.
  var targetThreadId: String? = nil
  /// New message has no room of its own. Keep the room that owns the resolved thread for navigation.
  var targetChannelId: String? = nil
  /// The document the designer is asked to change.
  var designContext: DocsDesignContext? = nil
}

/// The To field is independent of the @ mentions in the text. Labels keep the audience visible on reload.
struct ChatMessageAddress: Codable, Equatable {
  var people: [String: String] = [:]
  var agents: [String: String] = [:]
  var count: Int { people.count + agents.count }
  var body: [String: [String]] { ["userIds": people.keys.sorted(), "agentIds": agents.keys.sorted()] }
}

/// The run and model can change while a Dev message is awaiting confirmation.
struct DevMessageDispatch: Codable, Equatable {
  enum Mode: String, Codable { case start, steer, queue }
  let mode: Mode
  let targetRunId: String?
  let provider: String?
  let model: String?
  /// The model's options as JSON, and how much the session may do without asking, where the person changed them.
  var options: String?
  var runtimeMode: String?
}

/// What survives a restart for one composer: its words, the files already uploaded, who was picked, and an
/// unresolved send. A draft holding a detected credential is never stored.
struct ChatStoredDraft: Codable, Equatable {
  var text = ""
  var alsoSend = false
  var attachments: [ChatDraftFile] = []
  var agents: [String: String] = [:]
  var people: [String: String] = [:]
  var attempt: ChatSendAttempt?
  var conversationKey: UUID?
  var address: ChatMessageAddress?
  var devDispatch: DevMessageDispatch?

  /// Nothing worth keeping: no words, no files and no send waiting on an answer.
  var isEmpty: Bool {
    (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && attachments.isEmpty && attempt == nil)
      || !ChatSecretScan.detect(text).isEmpty
  }
}

/// Composer drafts on the device, one file per destination inside one folder per person, team and server.
/// The folder stays out of backups and its files are readable only while the device is unlocked.
final class ChatDraftStore {
  private let folder: URL
  /// Whose shelf it is, or nil in a folder of a check's own.
  private let user: String?
  private let queue = DispatchQueue(label: "works.nessie.chat.drafts", qos: .utility)

  init(scope: ChatDraftScope, directory: URL? = nil) {
    let key = [scope.endpoint.absoluteString, scope.user, scope.organization, scope.team].joined(separator: "|")
    let name = PersonStore.digest(key)
    user = directory == nil ? scope.user : nil
    folder = directory?.appendingPathComponent(name, isDirectory: true)
      ?? PersonStore.item(name, on: .messages, user: scope.user)
  }

  private func file(_ destination: String) -> URL {
    folder.appendingPathComponent(PersonStore.digest(destination) + ".json")
  }

  func read(_ destination: String) -> ChatStoredDraft? {
    queue.sync {
      guard let data = try? Data(contentsOf: file(destination)),
        let stored = try? JSONDecoder().decode(ChatStoredDraft.self, from: data), !stored.isEmpty
      else { return nil }
      return stored
    }
  }

  /// Writes the draft, or removes the file when there is nothing to keep. Returns once it is on disk.
  @discardableResult
  func write(_ destination: String, _ draft: ChatStoredDraft) -> Bool {
    queue.sync {
      let target = file(destination)
      do {
        if draft.isEmpty {
          if FileManager.default.fileExists(atPath: target.path) { try FileManager.default.removeItem(at: target) }
          return true
        }
        let data = try JSONEncoder().encode(draft)
        if let user { try PersonStore.open(folder, user: user) } else {
          try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
        try data.write(to: target, options: [.atomic, .completeFileProtection])
        return true
      } catch {
        return false
      }
    }
  }
}

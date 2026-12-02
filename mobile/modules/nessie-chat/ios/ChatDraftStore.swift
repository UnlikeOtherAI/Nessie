import CryptoKit
import Foundation

/// A file already uploaded for a draft. A restored draft needs only its id; the bytes live on the server.
struct ChatDraftFile: Codable, Hashable, Identifiable {
  let id: String
  let filename: String
}

/// The exact request of a send whose outcome is not known, kept so that a retry is the same request: the same
/// key, the same words, the same files and the same audience. A retry never composes a second message.
struct ChatSendAttempt: Codable, Equatable {
  struct DirectCopy: Codable, Equatable {
    let userId: String
    let clientMessageId: String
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
  private let queue = DispatchQueue(label: "works.nessie.chat.drafts", qos: .utility)

  init(scope: ChatDraftScope, directory: URL? = nil) {
    let key = [scope.endpoint.absoluteString, scope.user, scope.organization, scope.team].joined(separator: "|")
    let root = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    folder = root.appendingPathComponent("NessieChatDrafts", isDirectory: true)
      .appendingPathComponent(Self.digest(key), isDirectory: true)
  }

  private static func digest(_ value: String) -> String {
    SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  private func file(_ destination: String) -> URL {
    folder.appendingPathComponent(Self.digest(destination) + ".json")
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
  func write(_ destination: String, _ draft: ChatStoredDraft) {
    queue.sync {
      let target = file(destination)
      guard !draft.isEmpty, let data = try? JSONEncoder().encode(draft) else {
        try? FileManager.default.removeItem(at: target)
        return
      }
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var parent = folder.deletingLastPathComponent()
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        try? parent.setResourceValues(excluded)
        try data.write(to: target, options: [.atomic, .completeFileProtection])
      } catch {
        // A draft that cannot be stored stays in memory for this session, as the web does.
      }
    }
  }
}

import Combine
import Foundation

final class ChatSessions: ObservableObject {
  static let shared = ChatSessions()
  @Published var sessions: [String: ChatAPI] = [:]
  private var drafts: ChatDrafts?

  func admit(_ grant: [String: String], origin: String) {
    guard let owner = grant["owner"] else { return }
    if let existing = sessions[owner] {
      existing.renew(grant, origin)
    } else if let api = ChatAPI(grant, origin, drafts: drafts) {
      if drafts !== api.drafts {
        retire("")
        drafts = api.drafts
      }
      sessions[owner] = api
    }
  }

  func retire(_ owner: String) {
    for id in Array(sessions.keys) where owner.isEmpty || id == owner {
      sessions.removeValue(forKey: id)?.retire()
    }
    if owner.isEmpty {
      drafts?.clear()
      drafts = nil
      // What a sign-in or team had read does not outlive it.
      ChatSeeds.shared.clear()
      ChatReadCache.shared.clear()
      Task { @MainActor in ChatAvatarStore.shared.clear(); ChatAvatarImages.clearCache() }
    }
  }

  static func clearCachedHome() {
    ChannelsHomeCache.shared.clearAll()
    ChatReadCache.shared.clearAllDisk()
    Task { await DevSnapshots.shared.clear() }
  }

  func retireScope(_ generation: String) {
    ChatSeeds.shared.clear(generation)
    ChatReadCache.shared.retire(generation)
    if drafts?.scope.generation == generation { retire("") }
  }
}

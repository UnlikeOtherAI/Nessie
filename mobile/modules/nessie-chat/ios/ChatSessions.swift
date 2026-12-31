import Combine
import Foundation

final class ChatSessions: ObservableObject {
  static let shared = ChatSessions()
  @Published var sessions: [String: ChatAPI] = [:]
  private var drafts: ChatDrafts?
  private var kept: [UUID: ChatAPI] = [:]

  /// A session for work that outlives its page, until it is released or the sign-in or team ends.
  func keep(_ api: ChatAPI) -> (id: UUID, api: ChatAPI)? {
    guard let copy = api.childPage(api.path, kept: true) else { return nil }
    let id = UUID()
    kept[id] = copy
    return (id, copy)
  }

  func release(_ id: UUID) {
    kept.removeValue(forKey: id)?.retire()
  }

  func admit(_ grant: [String: String], origin: String) {
    guard let owner = grant["owner"] else { return }
    if let user = grant["userId"] { PersonStore.arrived(user) }
    if let existing = sessions[owner] {
      existing.renew(grant, origin)
    } else if let api = ChatAPI(grant, origin, drafts: drafts) {
      if drafts !== api.drafts {
        retire("")
        drafts = api.drafts
      }
      sessions[owner] = api
      // Calls ring from the session's own event stream, whoever is on screen.
      Task { @MainActor in
        CallRingCenter.shared.admit(api)
        HomeWidgetLibrary.shared.admit(api)
      }
    }
  }

  func retire(_ owner: String) {
    for id in Array(sessions.keys) where owner.isEmpty || id == owner {
      sessions.removeValue(forKey: id)?.retire()
    }
    if owner.isEmpty {
      FinanceAdmissionLease.clear()
      for id in Array(kept.keys) { release(id) }
      drafts?.clear()
      drafts = nil
      // What a sign-in or team had read does not outlive it.
      ChatSeeds.shared.clear()
      ChatReadCache.shared.clear()
      DevSnapshots.shared.clearMemory()
      Task { @MainActor in
        ChatVoiceProvisioner.retire()
        ChatAvatarStore.shared.clear()
        ChatAvatarImages.clearCache()
      }
    }
  }

  func trimMemory() {
    for api in sessions.values { api.trimMemory() }
    for api in kept.values { api.trimMemory() }
  }

  /// `keepsReads` when the session goes on in another team: `keepReads` decides then whose reads stay.
  static func clearCachedHome(keepsReads: Bool) {
    ChannelsHomeCache.shared.clearAll()
    if !keepsReads { ChatReadCache.shared.clearAllDisk() }
    Task { await DevSnapshots.shared.clear() }
  }

  /// The teams of the person who is signed in. Without a team nothing may be held.
  static func keepReads(origin: String, user: String, teams: [[String: String]]) {
    ChatReadCache.shared.keepOnly(Set(teams.compactMap { team in
      guard let id = team["teamId"], let organization = team["organizationId"] else { return nil }
      return ChatReadCache.scope(origin: origin, user: user, organization: organization, team: id)
    }))
  }

  func retireScope(_ generation: String) {
    ChatSeeds.shared.clear(generation)
    ChatReadCache.shared.retire(generation)
    Task { @MainActor in ChatVoiceProvisioner.retire(generation: generation) }
    if drafts?.scope.generation == generation { retire("") }
  }
}

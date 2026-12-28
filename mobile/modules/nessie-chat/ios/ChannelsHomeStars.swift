import NessieUI

extension ChannelsHomeStore {
  /// Star or unstar what a row's menu offers, as the web's `toggleStar` does (`useAdminShell.ts`).
  /// A project's star is a preference and nothing else. A person, an agent or a room is a favourite,
  /// with an older preference entry for the same conversation cleared on unstar. A refusal is said,
  /// and the list is read again so it keeps only what the server took.
  func setStar(type: String, id: String, room: String?, add: Bool) async {
    guard let api, api.isActive, let held = data else { return }
    do {
      if type == "project" {
        data?.me = try await ProjectStars.set(id, on: add, me: held.me, api: api)
      } else {
        let direct = held.channels.first {
          $0.id == room && $0["type"].text == "dm" && !$0["isGroupDm"].yes
        }
        let target: ConversationStar
        if add, type == "agent", let channel = direct,
          let agent = held.agents.first(where: { $0.id == id }) {
          target = ConversationStar(channel: channel, agent: agent)
        } else {
          target = ConversationStar(type: type, id: id, roomID: direct?.id)
        }
        if !add, let kept = target.removingPreference(from: held.me) {
          data?.me = try await api.get("/api/auth/me/preferences", "PATCH", ["starred": kept])
        }
        for endpoint in target.paths(adding: add, favorites: held.favorites) {
          guard api.isActive, !Task.isCancelled else { return }
          _ = try await api.page(endpoint, add ? "PUT" : "DELETE")
        }
      }
      guard api.isActive, !Task.isCancelled else { return }
      if let current = data { api.cachedHome = current }
      await reload()
    } catch is CancellationError {
    } catch {
      guard api.isActive, !Task.isCancelled else { return }
      toast = NessieToast(chatFormError(error, "Could not complete this action. Try again."))
    }
  }
}

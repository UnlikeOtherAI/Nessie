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
        let starred = held.me["user"]["preferences"]["starred"].items
        let same: (ChatValue) -> Bool = {
          ($0["type"].text == type && $0.id == id) || (room != nil && $0.id == room)
        }
        if !add, starred.contains(where: same) {
          let kept = starred.filter { !same($0) }.map { ["type": $0["type"].text, "id": $0.id] }
          data?.me = try await api.get("/api/auth/me/preferences", "PATCH", ["starred": kept])
        }
        _ = try await api.page("/api/v1/messaging/favorites/" + type + "/" + id, add ? "PUT" : "DELETE")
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

import Foundation

/// A project's star, which lives in the person's preferences as on the web (`useStarredItems.ts`):
/// the whole `starred` list goes back with the project added at the end, or taken out. The
/// favourites API has no project to offer, so a star sent there is refused.
enum ProjectStars {
  /// Everything starred in a `me` record: channels, projects and people.
  static func starred(in me: ChatValue) -> [ChatValue] { me["user"]["preferences"]["starred"].items }

  /// The projects a `me` record says are starred.
  static func ids(in me: ChatValue) -> Set<String> {
    Set(starred(in: me).filter { $0["type"].text == "project" }.map(\.id))
  }

  /// The list sent with a change: what is held, without the project, and with it last when it is starred.
  static func list(_ starred: [ChatValue], project: String, on: Bool) -> [[String: Any]] {
    let kept = starred.filter { !($0["type"].text == "project" && $0.id == project) }
    var next: [[String: Any]] = kept.map { ["type": $0["type"].text, "id": $0.id] }
    if on { next.append(["type": "project", "id": project]) }
    return next
  }

  /// `me` as the server saved it, which says what is starred now. `me` is the list last known, so
  /// a star saved a moment before is not written over by an older copy of it.
  static func set(_ project: String, on: Bool, me: ChatValue, api: ChatAPI) async throws -> ChatValue {
    try await api.get("/api/auth/me/preferences", "PATCH",
      ["starred": list(starred(in: me), project: project, on: on)])
  }
}

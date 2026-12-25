import Foundation

/// The names behind the ids on comments, versions and changes. A directory that cannot be read leaves them unnamed.
struct DocsNames {
  private var people: [String: String] = [:]
  private var agents: [String: String] = [:]

  static func load(_ api: ChatAPI) async -> DocsNames {
    var names = DocsNames()
    do {
      for user in try await api.get("/api/v1/identity/users").items { names.people[user.id] = user.label }
      for agent in try await api.get("/api/v1/agents").items { names.agents[agent.id] = agent.label }
    } catch {
      NSLog("Docs: names could not be read: %@", error.localizedDescription)
    }
    return names
  }

  func name(_ kind: String, _ id: String) -> String {
    if kind == "agent" { return agents[id] ?? docsText("comments.agent") }
    return people[id] ?? docsText("activity.someone")
  }

  /// The author of one change in a page's history.
  func actor(_ actor: ChatValue) -> String {
    switch actor["kind"].text {
    case "user": return name("user", actor["userId"].text)
    case "agent": return name("agent", actor["agentId"].text)
    case "delegated":
      let owner = actor["owner"]["name"].text
      return owner.isEmpty ? docsText("activity.someone") : owner
    case "source": return docsText("activity.source")
    case "system": return docsText("activity.system")
    default: return docsText("activity.someone")
    }
  }
}

extension DocsAPI {
  private static func annotationPath(_ id: String) -> String {
    "/api/v1/knowledge/annotations/" + ClientsLink.segment(id)
  }

  private static func historyPath(_ pageID: String) -> String {
    "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID)
  }

  static func annotations(_ api: ChatAPI, pageID: String) async throws -> [ChatValue] {
    try await api.get(historyPath(pageID) + "/annotations").items
  }

  /// The notes made on passages, without the comments on the page as a whole.
  static func notes(_ api: ChatAPI, pageID: String) async throws -> [ChatValue] {
    try await api.get(historyPath(pageID) + "/annotations?kind=note").items
  }

  static func addNote(
    _ api: ChatAPI, pageID: String, anchor: DocsAnchor, versionID: String?, body: String
  ) async throws {
    var note: [String: Any] = ["anchor": anchor.wire, "body": body]
    if let versionID { note["anchorVersionId"] = versionID }
    _ = try await api.get(historyPath(pageID) + "/notes", "POST", note)
  }

  /// Whether the project a page belongs to was put away. Its comments are then only read.
  static func isArchived(_ api: ChatAPI, page: DocsPage) async -> Bool {
    let project = page.value["projectId"].text
    guard !project.isEmpty else { return false }
    do {
      let projects = try await api.get("/api/v1/tasks/projects").items
      return projects.contains { $0.id == project && !$0["archivedAt"].text.isEmpty }
    } catch {
      NSLog("Docs: projects could not be read: %@", error.localizedDescription)
      return false
    }
  }

  static func comment(_ api: ChatAPI, pageID: String, body: String) async throws {
    _ = try await api.get(historyPath(pageID) + "/comments", "POST", ["body": body])
  }

  static func reply(_ api: ChatAPI, to id: String, body: String) async throws {
    _ = try await api.get(annotationPath(id) + "/replies", "POST", ["body": body])
  }

  static func editComment(_ api: ChatAPI, id: String, body: String) async throws {
    _ = try await api.get(annotationPath(id), "PATCH", ["body": body])
  }

  static func deleteComment(_ api: ChatAPI, id: String) async throws {
    _ = try await api.get(annotationPath(id), "DELETE")
  }

  static func react(_ api: ChatAPI, id: String, emoji: String) async throws {
    _ = try await api.get(annotationPath(id) + "/reactions", "POST", ["emoji": emoji])
  }

  static func setResolved(_ api: ChatAPI, id: String, resolved: Bool) async throws {
    _ = try await api.get(annotationPath(id) + (resolved ? "/resolve" : "/reopen"), "POST", [:])
  }

  static func versions(_ api: ChatAPI, pageID: String) async throws -> [DocsVersion] {
    let found = try await api.get(historyPath(pageID) + "/versions").items.compactMap { DocsVersion($0) }
    return found.sorted { $0.number > $1.number }
  }

  static func version(_ api: ChatAPI, pageID: String, pin: DocsPin) async throws -> DocsVersion {
    let query = pin.draftRevision.isEmpty ? "" : "?draftRevision=" + ClientsLink.segment(pin.draftRevision)
    let path = historyPath(pageID) + "/versions/" + ClientsLink.segment(pin.versionID) + query
    guard let version = DocsVersion(try await api.get(path)) else {
      throw ChatFailure(message: docsText("version.unavailable"))
    }
    return version
  }

  /// An older version comes back as a new one, so nothing written since is lost.
  static func restore(_ api: ChatAPI, pageID: String, versionID: String) async throws {
    let path = historyPath(pageID) + "/versions/" + ClientsLink.segment(versionID) + "/restore"
    _ = try await api.get(path, "POST", [:])
  }

  static func activity(_ api: ChatAPI, pageID: String, before: String?) async throws -> ChatValue {
    let query = before.map { "?before=" + ClientsLink.segment($0) } ?? ""
    return try await api.get(historyPath(pageID) + "/activity" + query)
  }
}

import Foundation

/// A person of the working team.
struct DocsPerson: Hashable {
  let id: String
  let name: String
}

/// Who can reach a page, and the settings of the folder that holds it.
extension DocsAPI {
  private static func pagePath(_ pageID: String) -> String {
    "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID)
  }

  private static func spacePath(_ spaceID: String) -> String {
    "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID)
  }

  static func info(_ api: ChatAPI, pageID: String) async throws -> ChatValue {
    try await api.get(pagePath(pageID) + "/info")
  }

  static func info(_ api: ChatAPI, spaceID: String) async throws -> ChatValue {
    try await api.get(spacePath(spaceID) + "/info")
  }

  /// The whole roster: a picker that shows only its first page cannot name everyone.
  static func teamPeople(_ api: ChatAPI) async throws -> [DocsPerson] {
    var people: [DocsPerson] = []
    var cursors = Set<String>()
    var cursor = ""
    repeat {
      let path = docsQuery("/api/v1/identity/team/members", ["limit": "100", "cursor": cursor])
      let response = try await api.page(path)
      for member in response["data"]["items"].items where !member["userId"].text.isEmpty {
        let name = member["displayName"].text
        people.append(DocsPerson(id: member["userId"].text, name: name.isEmpty ? member["email"].text : name))
      }
      cursor = response["meta"]["hasMore"].yes ? response["meta"]["nextCursor"].text : ""
    } while !cursor.isEmpty && cursors.insert(cursor).inserted
    return people
  }

  static func shares(_ api: ChatAPI, pageID: String) async throws -> [ChatValue] {
    try await api.get(pagePath(pageID) + "/shares").items
  }

  static func share(_ api: ChatAPI, pageID: String, userID: String, access: String) async throws {
    _ = try await api.get(pagePath(pageID) + "/shares", "POST", ["granteeUserId": userID, "access": access])
  }

  static func setShare(_ api: ChatAPI, pageID: String, userID: String, access: String) async throws {
    let path = pagePath(pageID) + "/shares/" + ClientsLink.segment(userID)
    _ = try await api.get(path, "PATCH", ["access": access])
  }

  static func unshare(_ api: ChatAPI, pageID: String, userID: String) async throws {
    _ = try await api.get(pagePath(pageID) + "/shares/" + ClientsLink.segment(userID), "DELETE")
  }

  static func publicLink(_ api: ChatAPI, pageID: String) async throws -> ChatValue {
    try await api.get(pagePath(pageID) + "/public-link")
  }

  /// With no policy the link opens for anyone who has it.
  static func createPublicLink(_ api: ChatAPI, pageID: String, policy: [String: Any]?) async throws {
    _ = try await api.get(pagePath(pageID) + "/public-link", "POST", policy)
  }

  static func stopPublicLink(_ api: ChatAPI, pageID: String) async throws {
    _ = try await api.get(pagePath(pageID) + "/public-link", "DELETE")
  }

  static func emailPublicLink(_ api: ChatAPI, pageID: String, email: String, createdAt: String) async throws {
    let path = pagePath(pageID) + "/public-link/email"
    _ = try await api.get(path, "POST", ["email": email, "createdAt": createdAt])
  }

  static func space(_ api: ChatAPI, id: String) async throws -> ChatValue {
    try await api.get(spacePath(id))
  }

  static func updateSpace(_ api: ChatAPI, id: String, changes: [String: Any]) async throws {
    _ = try await api.get(spacePath(id), "PATCH", changes)
  }

  static func deleteSpace(_ api: ChatAPI, id: String) async throws {
    _ = try await api.get(spacePath(id), "DELETE")
  }

  static func storage(_ api: ChatAPI, scope: String, id: String = "") async throws -> ChatValue {
    try await api.get(docsQuery("/api/v1/knowledge/storage-usage", ["scopeType": scope, "scopeId": id]))
  }

  /// A link that opens the page for whoever already has access to it. The shared address names no team, so
  /// where the team has its own address the link uses that one, as the web's does when copied there.
  static func internalLink(_ api: ChatAPI, page: DocsPage) async throws -> String? {
    var home = api.adminOrigin
    let me = try await api.get("/api/auth/me")
    if let team = me["uoaTeams"].items.first(where: { $0["active"].yes })?["teamId"].text, !team.isEmpty {
      let query = ["teamId": team, "shape": "path"]
      let address = try await api.get(docsQuery("/api/hosts/address", query))["url"].text
      if !address.isEmpty { home = URL(string: address) ?? home }
    }
    guard let home, var parts = URLComponents(url: home, resolvingAgainstBaseURL: false) else { return nil }
    let path = "/knowledge-base/spaces/" + ClientsLink.segment(page.spaceID)
    let base = parts.percentEncodedPath
    parts.percentEncodedPath = (base.hasSuffix("/") ? String(base.dropLast()) : base) + path
    parts.queryItems = [URLQueryItem(name: page.kind == "folder" ? "folder" : "pageId", value: page.id)]
    return parts.string
  }
}

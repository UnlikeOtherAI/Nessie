import Foundation

/// A root folder something can be moved or copied into.
struct DocsDestinationSpace: Identifiable, Hashable {
  enum Role { case personal, project, agent, shared }

  let id: String
  let name: String
  let role: Role
  let visibility: String
  let projectName: String

  init?(_ value: ChatValue, role: Role) {
    guard !value["spaceId"].text.isEmpty, value["canWrite"].yes else { return nil }
    id = value["spaceId"].text
    name = value["name"].text
    self.role = value["ownerAgentId"].text.isEmpty ? role : .agent
    visibility = value["visibility"].text
    projectName = value["projectName"].text
  }

  /// Who will be able to read what lands here: said before a person confirms.
  func audience(of count: Int) -> String {
    let subject = docsText(count == 1 ? "move.it" : "move.them")
    let values = ["name": name, "subject": subject]
    if role == .agent { return docsText("move.audienceAgent", values) }
    if role == .personal { return docsText("move.audiencePersonal", values) }
    if role == .project || visibility == "project" {
      return docsText("move.audienceProject", ["name": projectName.isEmpty ? name : projectName, "subject": subject])
    }
    return docsText(visibility == "organization" ? "move.audienceOrg" : "move.audienceShared", values)
  }
}

/// A transfer the server took on as a job.
struct DocsTransferState {
  let status: String
  let done: Int
  let total: Int

  var finished: Bool { status == "done" || status == "failed" }
}

extension DocsAPI {
  private static func pagePath(_ id: String) -> String { "/api/v1/knowledge/pages/" + ClientsLink.segment(id) }

  /// The server archives the row and removes its stored files. Nothing brings it back.
  static func delete(_ api: ChatAPI, pageID: String) async throws {
    _ = try await api.get(pagePath(pageID), "DELETE")
  }

  /// How many items a folder holds, hidden ones included; nil when it cannot be said.
  static func folderCount(_ api: ChatAPI, folderID: String) async -> Int? {
    do {
      let info = try await api.get(pagePath(folderID) + "/info")
      guard case .object(let counts) = info["counts"], !info["truncated"].yes else { return nil }
      return counts.values.reduce(0) { $0 + $1.count }
    } catch {
      // A folder of unknown size is asked about as a full one.
      NSLog("Docs: a folder could not be counted: %@", error.localizedDescription)
      return nil
    }
  }

  static func destinations(_ api: ChatAPI) async throws -> [DocsDestinationSpace] {
    let root = try await api.get("/api/v1/knowledge/root")
    var found = [DocsDestinationSpace(root["myDocuments"], role: .personal)]
    found += root["projects"].items.map { DocsDestinationSpace($0["space"], role: .project) }
    found += root["agentHomes"].items.map { DocsDestinationSpace($0, role: .agent) }
    found += root["shared"].items.map { DocsDestinationSpace($0, role: .shared) }
    return found.compactMap { $0 }
  }

  /// Every row of a cursor-paged list: a person looking for a space must find the oldest one too.
  static func everyRow(_ api: ChatAPI, _ path: String, _ values: [String: String] = [:]) async throws -> [ChatValue] {
    var next = ""
    var seen: Set<String> = []
    var found: [ChatValue] = []
    repeat {
      var query = values
      query["cursor"] = next
      query["limit"] = "100"
      let response = try await api.page(docsQuery(path, query))
      found += response["data"].items
      next = response["meta"]["hasMore"].yes ? response["meta"]["nextCursor"].text : ""
    } while !next.isEmpty && seen.insert(next).inserted
    return found
  }

  static func pages(_ api: ChatAPI, spaceID: String) async throws -> [DocsPage] {
    let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID) + "/page-summaries"
    return try await api.get(path).items.compactMap { DocsPage($0) }
  }

  /// A move inside one space, refused when the page changed since it was listed.
  static func move(_ api: ChatAPI, page: DocsPage, parentID: String?) async throws {
    let body: [String: Any] = ["parentPageId": parentID.map { $0 as Any } ?? NSNull()]
    _ = try await api.docsFenced(pagePath(page.id) + "/move", "POST", body, revision: page.revision)
  }

  /// A move or a copy into another space. Returns the job to follow when the server queued one.
  static func transfer(
    _ api: ChatAPI, operation: String, pageIDs: [String], spaceID: String, parentID: String?
  ) async throws -> String? {
    let target: [String: Any] = ["spaceId": spaceID, "parentPageId": parentID.map { $0 as Any } ?? NSNull()]
    let body: [String: Any] = [
      "operation": operation, "pageIds": pageIDs, "target": target, "acknowledged": true
    ]
    let result = try await api.get("/api/v1/knowledge/transfers", "POST", body)
    return result["status"].text == "queued" ? result["transferId"].text : nil
  }

  static func transferState(_ api: ChatAPI, id: String) async throws -> DocsTransferState {
    let found = try await api.get("/api/v1/knowledge/transfers/" + ClientsLink.segment(id))
    return DocsTransferState(status: found["status"].text, done: found["done"].count, total: found["total"].count)
  }

  /// The sentence for a refused move, by the server's code.
  static func moveRefusal(_ error: Error) -> String {
    let codes = [
      "KNOWLEDGE_PAGE_NOT_FOUND": "notFound", "KNOWLEDGE_MUTATION_CONFLICT": "busy",
      "TRANSFER_INTO_SELF": "intoSelf", "TRANSFER_AGENT_CORE_DOCUMENT": "agentCore",
      "TRANSFER_TASK_BOUND": "taskBound", "TRANSFER_COPY_SPREADSHEET": "spreadsheetCopy",
      "TRANSFER_WIDENS_BASIS": "widerAudience", "STORAGE_QUOTA_EXCEEDED": "quota",
      "TRANSFER_MIXED_SOURCES": "mixed"
    ]
    let code = (error as? ChatFailure)?.code ?? ""
    return docsText("move.refusal." + (codes[code] ?? "default"))
  }
}

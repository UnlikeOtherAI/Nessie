import Foundation
import NessieUI

/// What a space holds, as the tree reads it.
struct DocsListing {
  let spaceID: String
  let name: String
  let pages: [DocsPage]
  /// Whether this person may add to the space.
  let writable: Bool
  /// Whether this person may decide who the space is for.
  let manageable: Bool
  /// The project the space belongs to, if it is a project's.
  var projectID = ""
  /// The project a table made from here starts in; empty makes it the team's. Every space names a project,
  /// so only a project's own folder or one the whole project reads counts.
  var tableProjectID = ""

  /// The pages directly in a folder; nil is the top, which also takes a page whose folder is not listed.
  func children(of folderID: String?) -> [DocsPage] {
    let known = Set(pages.map(\.id))
    return pages.filter { page in
      if let folderID { return page.parentID == folderID }
      return page.parentID.map { !known.contains($0) } ?? true
    }
    .sorted { left, right in
      if (left.kind == "folder") != (right.kind == "folder") { return left.kind == "folder" }
      return left.title.localizedStandardCompare(right.title) == .orderedAscending
    }
  }

  /// The ids from the top of the space down to a page, as an `items/…` address writes them.
  func chain(to page: DocsPage?) -> [String] {
    guard let page else { return [] }
    var chain = [page.id]
    var parent = page.parentID
    while let id = parent, !chain.contains(id) {
      guard let above = pages.first(where: { $0.id == id }) else { break }
      chain.insert(id, at: 0)
      parent = above.parentID
    }
    return chain
  }
}

extension DocsPage {
  var icon: NessieIconName {
    switch kind {
    case "folder": return .folder
    case "file": return .paperclip
    case "spreadsheet": return .fileSpreadsheet
    case "package": return .shapes
    default: return .fileText
    }
  }
}

extension DocsAPI {
  static func spaceID(_ api: ChatAPI, owner: DocsOwner) async throws -> String {
    switch owner {
    case .space(let id), .projectSpace(_, let id): return id
    case .project(let id):
      let path = "/api/v1/knowledge/projects/" + ClientsLink.segment(id) + "/documents"
      return try await api.get(path, "POST", [:]).id
    case .agent(let id):
      let homes = try await api.get("/api/v1/knowledge/root")["agentHomes"].items
      guard let home = homes.first(where: { $0["ownerAgentId"].text == id }) else {
        throw ChatFailure(message: docsText("error.documentLoad"), status: 404)
      }
      return home["spaceId"].text
    }
  }

  /// The pages under an owner. A folder shared on its own lives in a space its reader cannot open,
  /// so the refusal is answered by asking for that folder's subtree alone.
  static func listing(_ api: ChatAPI, owner: DocsOwner, folder: DocsPage?) async throws -> DocsListing {
    let id: String
    if let folder { id = folder.spaceID } else { id = try await spaceID(api, owner: owner) }
    let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(id)
    var summaries = path + "/page-summaries"
    var name = ""
    var projectID = ""
    var tableProjectID = ""
    do {
      let space = try await api.get(path)
      name = space["name"].text
      projectID = space["projectId"].text
      tableProjectID = tableProject(space)
    } catch let failure as ChatFailure where folder != nil && [403, 404].contains(failure.status ?? 0) {
      summaries += "?rootPageId=" + ClientsLink.segment(folder?.id ?? "")
    }
    let rows = try await api.get(summaries).items
    let rights = try await rights(api, spaceID: id)
    return DocsListing(
      spaceID: id, name: name, pages: rows.compactMap { DocsPage($0) },
      writable: rights["canWrite"].yes, manageable: rights["canManageAccess"].yes,
      projectID: projectID, tableProjectID: tableProjectID)
  }

  private static func tableProject(_ space: ChatValue) -> String {
    let shared = space["metadata"]["projectDocuments"].yes || space["visibility"].text == "project"
    return shared ? space["projectId"].text : ""
  }

  /// A space a person may not even see in the directory is one they may not add to.
  /// What was last read for this folder, shown while it is read again.
  static func cachedListing(_ api: ChatAPI, owner: DocsOwner, folder: DocsPage?) -> DocsListing? {
    let known: String?
    switch owner {
    case .space(let id), .projectSpace(_, let id): known = id
    case .project, .agent: known = nil
    }
    guard let id = folder?.spaceID ?? known else { return nil }
    let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(id)
    guard let rows = api.cachedGet(path + "/page-summaries"),
      let space = api.cachedGet(path),
      let found = api.cachedGet("/api/v1/knowledge/directory/spaces/" + ClientsLink.segment(id))
    else { return nil }
    return DocsListing(
      spaceID: id, name: space["name"].text, pages: rows.items.compactMap { DocsPage($0) },
      writable: found["root"]["canWrite"].yes, manageable: found["root"]["canManageAccess"].yes,
      projectID: space["projectId"].text, tableProjectID: tableProject(space))
  }

  static func canWrite(_ api: ChatAPI, spaceID: String) async throws -> Bool {
    try await rights(api, spaceID: spaceID)["canWrite"].yes
  }

  private static func rights(_ api: ChatAPI, spaceID: String) async throws -> ChatValue {
    do {
      let path = "/api/v1/knowledge/directory/spaces/" + ClientsLink.segment(spaceID)
      return try await api.get(path)["root"]
    } catch let failure as ChatFailure where [403, 404].contains(failure.status ?? 0) {
      return .null
    }
  }

  /// A new, empty document or folder.
  static func createPage(
    _ api: ChatAPI, spaceID: String, parentID: String?, kind: String, title: String, body written: String? = nil
  ) async throws -> DocsPage {
    // A spreadsheet has its own route, which makes the workbook behind the page.
    let sheet = kind == "spreadsheet"
    var body: [String: Any] = sheet ? ["title": title] : ["title": title, "kind": kind]
    if let parentID { body["parentPageId"] = parentID }
    if let written { body["body"] = written }
    let space = "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID)
    let path = space + (sheet ? "/spreadsheets" : "/pages")
    guard let page = DocsPage(try await api.get(path, "POST", body)) else {
      throw ChatFailure(message: docsText("error.actionFailed"))
    }
    return page
  }
}

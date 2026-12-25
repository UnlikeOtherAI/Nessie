import Foundation
import NessieUI

/// One saved state of a document or file.
struct DocsVersion: Hashable {
  let id: String
  let number: Int
  let body: String
  let attachmentID: String
  let changeComment: String
  let createdAt: String
  let draftRevision: Int
  let authorType: String
  let authorID: String

  /// The version a reader sees: what was published for a published document, the latest for everything else.
  static func shown(of page: DocsPage) -> DocsVersion? {
    page.publishedReadOnly ? page.publishedVersion : page.latestVersion
  }
}

extension DocsVersion {
  init?(_ value: ChatValue) {
    guard !value.id.isEmpty else { return nil }
    self.init(
      id: value.id, number: value["versionNumber"].count, body: value["body"].text,
      attachmentID: value["attachmentId"].text, changeComment: value["changeComment"].text,
      createdAt: value["createdAt"].text, draftRevision: value["draftRevision"].count,
      authorType: value["authorType"].text, authorID: value["authorId"].text)
  }

  /// Which saved state of a file this is.
  var file: DocsFileRevision { DocsFileRevision(id: id, number: number, draft: draftRevision) }
}

/// A page of a space: a document, a folder, a file, a spreadsheet or a package.
struct DocsPage: Hashable {
  let value: ChatValue
  let id: String
  let spaceID: String
  let title: String
  let kind: String
  let status: String
  let summary: String
  let labels: [String]
  let parentID: String?
  let mime: String
  let sizeBytes: String
  let updatedAt: String
  let latestVersion: DocsVersion?
  let publishedVersion: DocsVersion?
  let publishedReadOnly: Bool
  let revision: Int

  /// A document or file whose draft a person may publish. An agent's own rules in a file have no such step.
  var canPublish: Bool {
    let isRules = ["identity", "working_rules"].contains(value["documentRole"].text)
    let publishes = kind == "document" || kind == "file" && !isRules
    return publishes && status == "draft" && !publishedReadOnly
  }

  /// The state of the page in the tone every list gives it.
  var tone: NessieTone {
    switch status {
    case "published": return .success
    case "draft": return .warning
    default: return .neutral
    }
  }
}

extension DocsPage {
  init?(_ value: ChatValue) {
    guard !value.id.isEmpty else { return nil }
    let parent = value["parentPageId"].text
    let folder = value["kind"].text == "folder" || value["isFolder"].yes
    self.init(
      value: value, id: value.id, spaceID: value["spaceId"].text, title: value["title"].text,
      kind: folder ? "folder" : value["kind"].text, status: value["status"].text, summary: value["summary"].text,
      labels: value["labels"].items.map(\.text), parentID: parent.isEmpty ? nil : parent, mime: value["mime"].text,
      sizeBytes: value["sizeBytes"].text, updatedAt: value["updatedAt"].text,
      latestVersion: DocsVersion(value["latestVersion"]), publishedVersion: DocsVersion(value["publishedVersion"]),
      publishedReadOnly: value["publishedReadOnly"].yes, revision: value["revision"].count)
  }
}

/// Reads and writes of documents, folders and files. Field names follow `packages/schemas`.
enum DocsAPI {
  static func page(_ api: ChatAPI, id: String) async throws -> DocsPage {
    guard let page = DocsPage(try await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(id))) else {
      throw ChatFailure(message: docsText("error.documentLoad"))
    }
    return page
  }

  /// What was last read for this page, shown while it is read again.
  static func cachedPage(_ api: ChatAPI, id: String) -> DocsPage? {
    api.cachedGet("/api/v1/knowledge/pages/" + ClientsLink.segment(id)).flatMap { DocsPage($0) }
  }

  /// Whether a failure says this person may no longer see what is on screen. Anything else keeps it.
  static func withdrawn(_ error: Error) -> Bool {
    [403, 404, 410].contains((error as? ChatFailure)?.status ?? 0)
  }

  /// A new name. Nothing else about the page is sent, so nothing else about it can change.
  static func rename(_ api: ChatAPI, id: String, title: String) async throws -> DocsPage {
    guard let page = DocsPage(try await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(id), "PATCH", [
      "title": title
    ])) else {
      throw ChatFailure(message: docsText("error.documentLoad"))
    }
    return page
  }

  /// Whether this person may change the page: by its space, or by a share that lets them write.
  static func canEdit(_ api: ChatAPI, page: DocsPage) async throws -> Bool {
    guard !page.publishedReadOnly else { return false }
    let found = try await api.get("/api/v1/knowledge/directory/pages/" + ClientsLink.segment(page.id))
    guard found["listInSpace"].yes else { return found["canEditSharedPage"].yes }
    let space = try await api.get("/api/v1/knowledge/directory/spaces/" + ClientsLink.segment(page.spaceID))
    return space["root"]["canWrite"].yes
  }

  /// Publishes exactly the version the page holds, if nobody has written since.
  static func publish(_ api: ChatAPI, page: DocsPage) async throws -> DocsPage {
    let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/publish"
    let body: [String: Any] = ["expectedVersionId": page.latestVersion?.id ?? ""]
    guard let published = DocsPage(try await api.docsFenced(path, "POST", body, revision: page.revision)) else {
      throw ChatFailure(message: docsText("error.actionFailed"))
    }
    return published
  }

  /// The body as typed blocks, read away from the main thread because a document can be long.
  static func content(of page: DocsPage) async -> DocsContent {
    guard let version = DocsVersion.shown(of: page), !version.body.isEmpty else { return .empty }
    let body = version.body
    return await Task.detached(priority: .userInitiated) { DocsContent.read(body) }.value
  }
}

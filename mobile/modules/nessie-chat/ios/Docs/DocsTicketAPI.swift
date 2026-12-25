import Foundation

/// A ticket's own documents and its links to documents kept elsewhere. See `api/src/routes/knowledge-tasks.ts`.
enum DocsTicketAPI {
  static func path(_ taskID: String) -> String { "/api/v1/knowledge/tasks/" + ClientsLink.segment(taskID) }

  /// `kind` is `document` or `spreadsheet`.
  static func create(_ api: ChatAPI, taskID: String, title: String, kind: String) async throws -> DocsPage {
    let body: [String: Any] = ["title": title, "kind": kind]
    guard let page = DocsPage(try await api.get(path(taskID) + "/pages", "POST", body)) else {
      throw ChatFailure(message: docsText("error.actionFailed"))
    }
    return page
  }

  static func upload(_ api: ChatAPI, taskID: String, file: DocsPickedFile) async throws {
    _ = try await api.upload(file.bytes(), name: file.name, mime: file.mime, path: path(taskID) + "/files")
  }

  /// Links a document. Returns where a copy would go when this board's people cannot read the original.
  static func link(_ api: ChatAPI, taskID: String, pageID: String) async throws -> ChatValue? {
    let result = try await api.get(path(taskID) + "/links", "POST", ["pageId": pageID])
    return result["status"].text == "copy_required" ? result["destination"] : nil
  }

  static func unlink(_ api: ChatAPI, taskID: String, pageID: String) async throws {
    _ = try await api.get(path(taskID) + "/links/" + ClientsLink.segment(pageID), "DELETE")
  }

  /// Copies a document into the ticket's project. Returns the job to follow when the server queued one.
  static func copy(_ api: ChatAPI, pageID: String, to destination: ChatValue) async throws -> String? {
    let parent = destination["parentPageId"].text
    let target: [String: Any] = [
      "spaceId": destination["spaceId"].text, "taskId": destination["taskId"].text,
      "parentPageId": parent.isEmpty ? NSNull() : parent as Any
    ]
    let body: [String: Any] = [
      "operation": "copy", "pageIds": [pageID], "target": target, "acknowledged": true
    ]
    let result = try await api.get("/api/v1/knowledge/transfers", "POST", body)
    return result["status"].text == "queued" ? result["transferId"].text : nil
  }
}

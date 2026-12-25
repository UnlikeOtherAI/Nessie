import Foundation
import NessieUI

/// One file of a wireframe as it can be shown: a page to draw, or the words of a file that is none.
struct DocsWireframeView: Decodable, Sendable {
  struct Page: Decodable, Sendable, Hashable {
    let path: String
    let name: String
  }

  let mode: String
  let pages: [Page]
  let path: String?
  let name: String?
  let document: NessieDrawnDocument?
  let source: String?
  let invalid: Bool?
}

/// What a tap did.
struct DocsWireframeTurn: Decodable, Sendable {
  struct Notice: Decodable, Sendable {
    let kind: String
    let detail: String

    var words: String {
      switch kind {
      case "submitted": return docsText("wireframe.submitted", ["values": detail])
      case "action": return docsText("wireframe.triggered", ["name": detail])
      default: return docsText("wireframe.actionError")
      }
    }
  }

  let document: NessieDrawnDocument
  let notices: [Notice]
  let ask: DocsWireframeQuestion?
  /// Milliseconds until something closes by itself.
  let later: Double?
  let page: String?
  let sibling: String?
}

/// A field of the wireframe that somebody tapped.
struct DocsWireframeQuestion: Decodable, Sendable {
  struct Option: Decodable, Sendable, Hashable {
    let value: String
    let title: String
  }

  let key: String
  let label: String
  let value: String
  let kind: String
  let options: [Option]?
}

/// Packages of one folder that know each other's routes: a large prototype is split across them.
struct DocsWireframeSibling: Sendable {
  let pageID: String
  let routes: [String: String]
}

enum DocsWireframeAPI {
  private static func path(_ id: String) -> String { "/api/v1/knowledge/pages/" + ClientsLink.segment(id) + "/package" }

  static func address(_ pageID: String, file: String) -> String {
    docsQuery(DocsLinks.address(pageID), ["wfPackage": pageID, "wfFile": file])
  }

  private struct Starter: Decodable, Sendable { let body: String }

  /// What a new wireframe holds: two pages that lead to each other, made by the code the web makes them with.
  @MainActor static func starter(_ title: String) async throws -> String {
    let request = [
      "screen": "", "action": "startWireframe", "title": title, "home": docsText("wireframe.home"),
      "about": docsText("wireframe.about"), "footer": docsText("wireframe.footer")
    ]
    guard let made = try await DrawingReader.ask(request, for: Starter.self) else {
      throw ChatFailure(message: docsText("wireframe.createError"))
    }
    return made.body
  }

  /// Cards or lines, for everybody who opens the wireframe.
  static func style(_ api: ChatAPI, page: DocsPage, mode: String) async throws {
    _ = try await api.get(path(page.id), "PATCH", [
      "revision": page.revision, "operations": [["type": "set_mode", "mode": mode]]
    ])
  }

  /// The routes of one package, or nil when it left the folder or this person may not see it.
  static func sibling(_ api: ChatAPI, id: String, beside page: DocsPage) async throws -> DocsWireframeSibling? {
    let index: ChatValue
    do {
      index = try await api.get(path(id) + "/routes")
    } catch {
      if DocsAPI.withdrawn(error) { return nil }
      throw error
    }
    guard index["spaceId"].text == page.spaceID, index["parentPageId"].text == (page.parentID ?? "") else { return nil }
    let routes = index["routes"].items.map { ($0["id"].text, $0["file"].text) }
    return DocsWireframeSibling(pageID: id, routes: Dictionary(routes, uniquingKeysWith: { first, _ in first }))
  }

  static func siblings(_ api: ChatAPI, of page: DocsPage) async throws -> [DocsWireframeSibling] {
    var found: [DocsWireframeSibling] = []
    for row in try await DocsAPI.pages(api, spaceID: page.spaceID)
    where row.kind == "package" && row.parentID == page.parentID && row.id != page.id {
      if let sibling = try await sibling(api, id: row.id, beside: page) { found.append(sibling) }
    }
    return found
  }
}

import Foundation

/// Whose documents an address is browsing, which decides the addresses of the rows under it.
/// The same rules live in docs/DocsPlace.kt.
enum DocsOwner: Equatable {
  case space(String)
  case project(String)
  case projectSpace(String, String)
  case agent(String)

  var projectID: String? {
    switch self {
    case .project(let id), .projectSpace(let id, _): return id
    case .space, .agent: return nil
    }
  }

  /// The address of a page under this owner, in the form the web writes: every folder on the way, then the page.
  func address(spaceID: String, chain: [String]) -> String {
    let base: String
    switch self {
    case .space: base = "/knowledge-base/spaces/" + DocsPlace.segment(spaceID)
    case .agent(let id): base = "/knowledge-base/agents/" + DocsPlace.segment(id)
    case .project(let id), .projectSpace(let id, _):
      base = "/projects/" + DocsPlace.segment(id) + "/docs/spaces/" + DocsPlace.segment(spaceID)
    }
    return chain.isEmpty ? base : base + "/items/" + chain.map(DocsPlace.segment).joined(separator: "/")
  }
}

/// One saved version an address asks for. Only a file is pinned to it, as on the web.
struct DocsPin: Equatable {
  let versionID: String
  let draftRevision: String

  static func of(_ address: String) -> DocsPin? {
    let items = URLComponents(string: address)?.queryItems ?? []
    let value = { (name: String) in items.first { $0.name == name }?.value ?? "" }
    let version = value("versionId")
    return version.isEmpty ? nil : DocsPin(versionID: version, draftRevision: value("draftRevision"))
  }
}

/// Where a Docs address points. Team tables have their own screens and are not parsed here.
enum DocsPlace: Equatable {
  case home
  case latest
  case sharedWithMe
  case agents
  case browse(DocsOwner)
  case page(String, DocsOwner?)
  case view(String)

  /// The team address can already include a path. Preserve it and the item's encoded segments.
  static func teamLink(home: URL, path: String) -> String? {
    guard var parts = URLComponents(url: home, resolvingAgainstBaseURL: false),
      let route = URLComponents(string: path) else { return nil }
    let base = parts.percentEncodedPath
    parts.percentEncodedPath = (base.hasSuffix("/") ? String(base.dropLast()) : base) + route.percentEncodedPath
    parts.percentEncodedQuery = route.percentEncodedQuery
    parts.fragment = nil
    return parts.string
  }

  static func segment(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: CharacterSet.alphanumerics.union(.init(charactersIn: "-_.~")))
      ?? value
  }

  /// The file an address opens in a wireframe. One that names another wireframe says nothing about this one.
  static func packageFile(in address: String, of pageID: String) -> String? {
    let items = URLComponents(string: address)?.queryItems ?? []
    let value = { (name: String) in items.first { $0.name == name }?.value ?? "" }
    let file = value("wfFile")
    return value("wfPackage") == pageID && !file.isEmpty ? file : nil
  }

  static func of(_ address: String) -> DocsPlace? {
    let pieces = address.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
    let parts = (pieces.first ?? "").split(separator: "/").map { String($0).removingPercentEncoding ?? String($0) }
    var query: [String: String] = [:]
    for pair in (pieces.count > 1 ? pieces[1] : "").split(separator: "&") {
      let item = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
      let value = item.count > 1 ? item[1] : ""
      if let key = item.first { query[key] = value.removingPercentEncoding ?? value }
    }
    switch parts.first {
    case "documents": return parts.count == 3 ? .page(parts[2], nil) : nil
    case "knowledge-base": return knowledge(parts, query)
    case "projects": return project(parts, query)
    default: return nil
    }
  }

  private static func knowledge(_ parts: [String], _ query: [String: String]) -> DocsPlace? {
    if parts.count > 1, parts[1] == "tables" { return nil }
    if let page = query["pageId"], !page.isEmpty { return .page(page, nil) }
    if parts.count == 1 {
      if let folder = query["folder"], !folder.isEmpty { return .page(folder, nil) }
      if let space = query["spaceId"], !space.isEmpty { return .browse(.space(space)) }
      return .home
    }
    switch parts[1] {
    case "latest": return parts.count == 2 ? .latest : nil
    case "shared-with-me": return parts.count == 2 ? .sharedWithMe : nil
    case "views": return parts.count == 3 ? .view(parts[2]) : nil
    case "pages": return parts.count == 3 ? .page(parts[2], nil) : nil
    case "agents":
      if parts.count == 2 { return .agents }
      return owned(parts, from: 2, owner: .agent(parts[2]), query)
    case "spaces": return parts.count > 2 ? owned(parts, from: 2, owner: .space(parts[2]), query) : nil
    default: return nil
    }
  }

  /// `…/<owner id>` optionally followed by `items/<folder>/…/<page>`; `at` is where the owner id stands.
  private static func owned(
    _ parts: [String], from at: Int, owner: DocsOwner, _ query: [String: String]
  ) -> DocsPlace? {
    if parts.count == at + 1 {
      if let folder = query["folder"], !folder.isEmpty { return .page(folder, owner) }
      return .browse(owner)
    }
    guard parts.count >= at + 3, parts[at + 1] == "items", let last = parts.last else { return nil }
    return .page(last, owner)
  }

  private static func project(_ parts: [String], _ query: [String: String]) -> DocsPlace? {
    guard parts.count >= 3, parts[2] == "docs" else { return nil }
    let owner = DocsOwner.project(parts[1])
    if parts.count > 3, parts[3] == "tables" { return nil }
    if let page = query["pageId"], !page.isEmpty { return .page(page, owner) }
    if parts.count == 3 {
      if let folder = query["folder"], !folder.isEmpty { return .page(folder, owner) }
      if let space = query["spaceId"], !space.isEmpty { return .browse(.projectSpace(parts[1], space)) }
      return .browse(owner)
    }
    switch parts[3] {
    case "spaces":
      return parts.count > 4 ? owned(parts, from: 4, owner: .projectSpace(parts[1], parts[4]), query) : nil
    case "folder": return parts.count == 5 ? .page(parts[4], owner) : nil
    default: return parts.count == 4 ? .page(parts[3], owner) : nil
    }
  }
}

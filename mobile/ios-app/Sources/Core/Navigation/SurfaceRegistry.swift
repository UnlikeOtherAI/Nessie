import Foundation

/// Surface metadata generated at build time from `admin/src/navigation/surfaces.ts` and
/// `packages/screen-bar/src/admin-pages.ts` so the pure-native iOS navigation reducer shares
/// the exact route hierarchy and parent chains with web and Android.
public struct SurfaceRow: Decodable, Sendable {
  public let pattern: String
  public let root: String
  public let section: String
  public let depth: Int
  public let type: String
  public let parent: String?
  public let splitInline: Bool?
  public let parentPath: String?
}

public struct SurfaceScreen: Equatable, Sendable {
  public let section: String
  public let depth: Int
  public let root: String
}

public struct AdminPageTable: Decodable, Sendable {
  public let pages: [String: String]
  public let twins: [String: String]
}

public final class SurfaceRegistry: @unchecked Sendable {
  public static let shared = SurfaceRegistry()

  private struct CompiledSurface {
    let row: SurfaceRow
    let regex: NSRegularExpression
  }

  private let lock = NSLock()
  private var compiled: [CompiledSurface]?
  private var adminTable: AdminPageTable?

  private init() {}

  public func match(_ pathname: String) -> (row: SurfaceRow, captures: [String])? {
    let normalized = ScreenBarRoutes.normalizePathname(pathname)
    let range = NSRange(normalized.startIndex..., in: normalized)
    for item in loadSurfaces() {
      guard let result = item.regex.firstMatch(in: normalized, range: range) else { continue }
      var captures: [String] = []
      for idx in 0..<result.numberOfRanges {
        let capRange = result.range(at: idx)
        if capRange.location != NSNotFound, let swiftRange = Range(capRange, in: normalized) {
          captures.append(String(normalized[swiftRange]))
        } else {
          captures.append("")
        }
      }
      return (item.row, captures)
    }
    return nil
  }

  public func rootPath(for address: String) -> String {
    match(address)?.row.root ?? "/channels"
  }

  public func section(for address: String) -> String? {
    match(address)?.row.section
  }

  public func belongsToOrigin(_ address: String) -> Bool {
    guard let row = match(address)?.row else { return false }
    return row.parent == "origin" && row.type == "detail" && row.depth > 1
  }

  public func screen(for pathname: String, split: Bool) -> SurfaceScreen? {
    guard let matched = match(pathname), matched.row.type != "redirect" else { return nil }
    let row = matched.row
    if split, row.splitInline == true, let parent = resolvedParent(row: row, captures: matched.captures) {
      return screen(for: parent, split: true)
    }
    let depth = split ? max(row.depth, 1) : row.depth
    return SurfaceScreen(section: row.section, depth: depth, root: row.root)
  }

  public func seedChain(for pathname: String, split: Bool) -> [String] {
    var chain: [String] = []
    var currentScreen = screen(for: pathname, split: split)
    var cursor = pathname
    var seen: Set<String> = [ScreenBarRoutes.normalizePathname(pathname)]
    while let active = currentScreen {
      guard let matched = match(cursor), matched.row.type != "root" else { break }
      let next = resolvedParent(row: matched.row, captures: matched.captures)
        ?? (matched.row.parent == "origin" ? matched.row.root : nil)
      guard let next, !seen.contains(next) else { break }
      seen.insert(next)
      guard let nextScreen = screen(for: next, split: split) else { break }
      if nextScreen.depth < active.depth { chain.append(next) }
      currentScreen = nextScreen
      cursor = next
    }
    return chain
  }

  public func adminPages() -> AdminPageTable {
    lock.lock()
    defer { lock.unlock() }
    if let adminTable { return adminTable }
    guard let url = Bundle.main.url(
      forResource: "admin-pages.generated", withExtension: "json", subdirectory: "Config"
    ),
          let data = try? Data(contentsOf: url),
          let decoded = try? JSONDecoder().decode(AdminPageTable.self, from: data)
    else { return AdminPageTable(pages: [:], twins: [:]) }
    adminTable = decoded
    return decoded
  }

  private func loadSurfaces() -> [CompiledSurface] {
    lock.lock()
    defer { lock.unlock() }
    if let compiled { return compiled }
    guard let url = Bundle.main.url(forResource: "surfaces.generated", withExtension: "json", subdirectory: "Config"),
          let data = try? Data(contentsOf: url),
          let rows = try? JSONDecoder().decode([SurfaceRow].self, from: data)
    else { return [] }
    let built: [CompiledSurface] = rows.compactMap { row in
      guard let regex = try? NSRegularExpression(pattern: row.pattern) else { return nil }
      return CompiledSurface(row: row, regex: regex)
    }
    compiled = built
    return built
  }

  private func resolvedParent(row: SurfaceRow, captures: [String]) -> String? {
    guard var template = row.parentPath else { return nil }
    for idx in 1..<captures.count {
      template = template.replacingOccurrences(of: "$\(idx)", with: captures[idx])
    }
    return template
  }

  /// Applies saved section ordering while keeping unknown or newly enabled sections appended in default order.
  public static func orderedNavigation<T>(_ items: [(id: String, value: T)], savedOrder: [String]) -> [T] {
    let byID = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0.value) })
    var seen: Set<String> = []
    var ordered: [T] = []
    for id in savedOrder {
      if let value = byID[id], seen.insert(id).inserted { ordered.append(value) }
    }
    for item in items where seen.insert(item.id).inserted {
      ordered.append(item.value)
    }
    return ordered
  }

  /// Maps work addresses (notifications, alerts, consent returns) into Nessie Family equivalents.
  public static func familyAddressOf(pathname: String, search: String) -> String? {
    let path = ScreenBarRoutes.normalizePathname(pathname)
    let query = ScreenBarRoutes.queryItems(search)
    let suffix = search.isEmpty ? "" : (search.hasPrefix("?") ? search : "?" + search)
    let parts = path.split(separator: "/").map(String.init)

    if parts.count == 4, parts[0] == "admin", parts[1] == "people", parts[3] == "conversations",
       let userID = parts[2].removingPercentEncoding {
      let encodedUser = ScreenBarRoutes.encodePathSegment(userID)
      if let threadID = query.first(where: { $0.name == "conversation" })?.value, !threadID.isEmpty {
        return "/family/parents/children/\(encodedUser)/chats/\(ScreenBarRoutes.encodePathSegment(threadID))"
      }
      return "/family/parents/children/\(encodedUser)"
    }
    if parts.count == 2 || parts.count == 3, parts[0] == "admin", parts[1] == "people" {
      return "/family/parents/people"
    }
    if path == "/admin/billing" { return "/family/parents/plan" }
    if parts.count >= 2, parts[0] == "settings", parts[1] == "accounts" || parts[1] == "profile" {
      return "/family/me"
    }
    if parts.count == 6, parts[0] == "channels", parts[2] == "threads", parts[4] == "replies",
       let channelID = parts[1].removingPercentEncoding,
       let threadID = parts[3].removingPercentEncoding,
       let rootID = parts[5].removingPercentEncoding {
      return "/family/chat/\(ScreenBarRoutes.encodePathSegment(channelID))"
        + "/threads/\(ScreenBarRoutes.encodePathSegment(threadID))"
        + "/replies/\(ScreenBarRoutes.encodePathSegment(rootID))\(suffix)"
    }
    if parts.count == 2, parts[0] == "channels", parts[1] != "new", parts[1] != "threads",
       let channelID = parts[1].removingPercentEncoding {
      return "/family/chat/\(ScreenBarRoutes.encodePathSegment(channelID))\(suffix)"
    }
    if path == "/channels" { return "/family/chat" }
    if parts.count == 3, parts[0] == "projects", parts[2] == "docs" {
      if let pageID = query.first(where: { $0.name == "pageId" })?.value, !pageID.isEmpty {
        return "/family/notes/\(ScreenBarRoutes.encodePathSegment(pageID))"
      }
      return "/family/notes"
    }
    if parts.count >= 3, parts[0] == "projects", parts[2] == "board" { return "/family/lists" }
    if parts.first == "knowledge-base" { return "/family/notes" }
    if parts.first == "agents" { return "/family/helpers" }
    return nil
  }
}

import CryptoKit
import Foundation

/// Display-only bar identity stored with the cached Channels menu so the cold-start
/// toolbar paints the active team and viewer immediately while the live session connects.
struct CachedHomeBar: Codable, Equatable {
  let teamName: String
  let teamPhoto: String
  let userName: String
  let userPhoto: String

  func toBar() -> ChannelsHomeData.Bar {
    ChannelsHomeData.Bar(
      teamName: teamName,
      teamPhoto: teamPhoto,
      userName: userName,
      userPhoto: userPhoto,
      presence: "online"
    )
  }
}

/// Safe navigation target cached for a row in the native Channels menu.
/// Privileged or mutating actions (mark read, star, create) are never cached.
enum CachedHomeRoute: Codable, Equatable {
  case path(String)
  case web(String)
  case person(String)
  case agent(String)
  case assistant

  var isValid: Bool {
    switch self {
    case .path(let value), .web(let value):
      return Self.isSafeRelativePath(value)
    case .person(let id), .agent(let id):
      return !id.isEmpty
    case .assistant:
      return true
    }
  }

  func toHomeAction() -> HomeAction {
    switch self {
    case .path(let value): return .open(.path(value))
    case .web(let value): return .web(value)
    case .person(let id): return .open(.person(userID: id))
    case .agent(let id): return .open(.agent(agentID: id))
    case .assistant: return .open(.assistant)
    }
  }

  private static func isSafeRelativePath(_ value: String) -> Bool {
    guard value.hasPrefix("/"), !value.hasPrefix("//") else { return false }
    return !value.unicodeScalars.contains { $0.value < 0x20 || $0.value == 0x7f }
  }
}

struct CachedHomeScope: Codable, Equatable, Sendable {
  let endpoint: String
  let userID: String
  let organizationID: String
  let teamID: String
}

/// On-device display snapshot of the native Channels home menu.
/// Contains no credentials, message bodies, mail bodies, or permissions; live data
/// replaces it as soon as the session connects and sign-out clears it immediately.
struct CachedChannelsHome: Codable, Equatable {
  static let currentVersion = 1
  static let maxAge: TimeInterval = 7 * 24 * 60 * 60

  let version: Int
  let savedAt: TimeInterval
  let endpoint: String
  let userID: String
  let organizationID: String
  let teamID: String
  let bar: CachedHomeBar
  let menu: MenuColumn
  let routes: [String: CachedHomeRoute]

  var scope: String {
    [userID, organizationID, teamID].joined(separator: ":")
  }

  func matches(endpoint: String, userID: String, organizationID: String, teamID: String) -> Bool {
    self.endpoint == endpoint
      && self.userID == userID
      && self.organizationID == organizationID
      && self.teamID == teamID
  }

  func isFresh(at now: Date) -> Bool {
    let nowSeconds = now.timeIntervalSince1970
    return version == Self.currentVersion
      && savedAt <= nowSeconds + 60
      && nowSeconds - savedAt < Self.maxAge
      && !endpoint.isEmpty
      && !userID.isEmpty
      && !teamID.isEmpty
      && !menu.entries.isEmpty
      && routes.values.allSatisfy(\.isValid)
  }

  func toChannelsHomeMenu() -> ChannelsHomeMenu {
    var actions: [String: HomeAction] = [:]
    for (key, route) in routes where route.isValid {
      actions[key] = route.toHomeAction()
    }
    return ChannelsHomeMenu(column: menu, actions: actions, context: [:])
  }

  static func from(
    data: ChannelsHomeData,
    menu: ChannelsHomeMenu,
    scope: CachedHomeScope,
    now: Date = Date()
  ) -> CachedChannelsHome {
    let sanitizedEntries = menu.column.entries.map { entry in
      // Live online/availability dots wait for the live read; navigation rows paint at once.
      MenuEntry(
        id: entry.id, kind: entry.kind, address: entry.address, depth: entry.depth, title: entry.title,
        hint: entry.hint, count: entry.count, countLabel: entry.countLabel, unread: entry.unread,
        unreadLabel: entry.unreadLabel, badge: entry.badge, badgeLabel: entry.badgeLabel,
        icon: entry.icon, avatar: entry.avatar, glyph: entry.glyph, expanded: entry.expanded,
        selected: nil, ancestor: entry.ancestor, emphasized: entry.emphasized,
        starred: entry.starred, presence: nil, accessories: entry.accessories,
        commands: entry.commands, context: nil, reorder: entry.reorder, reorderGroup: entry.reorderGroup
      )
    }
    var routes: [String: CachedHomeRoute] = [:]
    for (key, action) in menu.actions {
      switch action {
      case .open(.path(let target)):
        let route = CachedHomeRoute.path(target)
        if route.isValid { routes[key] = route }
      case .open(.person(let id)):
        let route = CachedHomeRoute.person(id)
        if route.isValid { routes[key] = route }
      case .open(.agent(let id)):
        let route = CachedHomeRoute.agent(id)
        if route.isValid { routes[key] = route }
      case .open(.assistant):
        routes[key] = .assistant
      case .web(let target):
        let route = CachedHomeRoute.web(target)
        if route.isValid { routes[key] = route }
      case .toggle, .toggleInbox, .create, .refreshMail, .reorderMail, .markRead, .star:
        break
      }
    }
    let liveBar = data.bar
    return CachedChannelsHome(
      version: currentVersion,
      savedAt: now.timeIntervalSince1970,
      endpoint: scope.endpoint,
      userID: scope.userID,
      organizationID: scope.organizationID,
      teamID: scope.teamID,
      bar: CachedHomeBar(
        teamName: liveBar.teamName,
        teamPhoto: liveBar.teamPhoto,
        userName: liveBar.userName,
        userPhoto: liveBar.userPhoto
      ),
      menu: MenuColumn(id: menu.column.id, label: menu.column.label, entries: sanitizedEntries),
      routes: routes
    )
  }
}

/// Persistent disk store for cached native Channels menus and synchronous startup chrome.
final class ChannelsHomeCache: @unchecked Sendable {
  private struct LastScope: Codable {
    let endpoint: String
    let userID: String
    let organizationID: String
    let teamID: String
  }

  private struct StartupThemePayload: Decodable {
    let type: String?
    let accent: String?
    let accentStrong: String?
    let background: String?
    let chatColors: [String: String]?
    let focusModeEnabled: Bool?
    let headerSurface: String?
    let headerText: String?
    let listSurface: String?
    let listText: String?
    let listTextMuted: String?
    let onAccent: String?
    let surface: String?
    let text: String?
    let textMuted: String?
  }

  static let shared = ChannelsHomeCache()
  private static let maxScopeFiles = 8
  private static let themeDefaultsKey = "nessie.startup.theme.v1"
  private static let tabsDefaultsKey = "nessie.startup.tabs.v1"

  private let directory: URL
  private let defaults: UserDefaults
  private let queue = DispatchQueue(label: "works.nessie.channels-home-cache", qos: .utility)

  init(directory: URL? = nil, defaults: UserDefaults = .standard) {
    if let directory {
      self.directory = directory
    } else {
      let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
        ?? FileManager.default.temporaryDirectory
      self.directory = base.appendingPathComponent("nessie-channels-home", isDirectory: true)
    }
    self.defaults = defaults
  }

  func save(_ snapshot: CachedChannelsHome) {
    queue.async { [self] in
      saveSync(snapshot)
    }
  }

  func saveSync(_ snapshot: CachedChannelsHome) {
    guard !snapshot.endpoint.isEmpty, !snapshot.userID.isEmpty, !snapshot.teamID.isEmpty,
      !snapshot.menu.entries.isEmpty else { return }
    let fileManager = FileManager.default
    do {
      try ensureDirectory(fileManager)
      let encoder = JSONEncoder()
      let payload = try encoder.encode(snapshot)
      let file = scopeFileURL(
        endpoint: snapshot.endpoint, userID: snapshot.userID,
        organizationID: snapshot.organizationID, teamID: snapshot.teamID
      )
      try writeProtected(payload, to: file)
      let pointer = LastScope(
        endpoint: snapshot.endpoint, userID: snapshot.userID,
        organizationID: snapshot.organizationID, teamID: snapshot.teamID
      )
      try writeProtected(try encoder.encode(pointer), to: lastFileURL(endpoint: snapshot.endpoint))
      pruneOldScopes(fileManager)
    } catch {
      // Caching is best-effort and must never fail live rendering.
    }
  }

  func load(
    endpoint: String,
    userID: String,
    organizationID: String,
    teamID: String,
    now: Date = Date()
  ) -> CachedChannelsHome? {
    let file = scopeFileURL(
      endpoint: endpoint, userID: userID, organizationID: organizationID, teamID: teamID
    )
    guard let data = try? Data(contentsOf: file) else { return nil }
    guard let decoded = try? JSONDecoder().decode(CachedChannelsHome.self, from: data),
      decoded.matches(
        endpoint: endpoint, userID: userID, organizationID: organizationID, teamID: teamID
      ),
      decoded.isFresh(at: now)
    else {
      try? FileManager.default.removeItem(at: file)
      return nil
    }
    return decoded
  }

  func loadLastActive(endpoint: String, now: Date = Date()) -> CachedChannelsHome? {
    let pointerFile = lastFileURL(endpoint: endpoint)
    guard let data = try? Data(contentsOf: pointerFile),
      let pointer = try? JSONDecoder().decode(LastScope.self, from: data),
      pointer.endpoint == endpoint
    else { return nil }
    return load(
      endpoint: pointer.endpoint,
      userID: pointer.userID,
      organizationID: pointer.organizationID,
      teamID: pointer.teamID,
      now: now
    )
  }

  func hasLastActive(endpoint: String, now: Date = Date()) -> Bool {
    loadLastActive(endpoint: endpoint, now: now) != nil
  }

  func clearAll() {
    defaults.removeObject(forKey: Self.themeDefaultsKey)
    defaults.removeObject(forKey: Self.tabsDefaultsKey)
    queue.sync {
      try? FileManager.default.removeItem(at: directory)
    }
  }

  func saveStartupTheme(_ json: String) {
    defaults.set(json, forKey: Self.themeDefaultsKey)
  }

  func readStartupTheme() -> String? {
    defaults.string(forKey: Self.themeDefaultsKey)
  }

  /// Pure colour tokens derived from the persisted startup theme so native
  /// stacks paint with the cached team palette before React delivers props.
  func readStartupPalette() -> [String: String] {
    guard let raw = readStartupTheme(),
      let data = raw.data(using: .utf8),
      let payload = try? JSONDecoder().decode(StartupThemePayload.self, from: data),
      payload.type == "theme"
    else { return [:] }
    func nonEmpty(_ value: String?) -> String? {
      guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
        return nil
      }
      return trimmed
    }
    var values: [String: String] = [:]
    if let chatColors = payload.chatColors {
      for (key, value) in chatColors {
        if let clean = nonEmpty(value) { values[key] = clean }
      }
    }
    let list = nonEmpty(payload.listSurface) ?? nonEmpty(payload.surface)
    let surface = nonEmpty(payload.chatColors?["surface"]) ?? nonEmpty(payload.background) ?? nonEmpty(payload.surface)
    let rail = nonEmpty(payload.headerSurface) ?? list
    let text = nonEmpty(payload.chatColors?["text"]) ?? nonEmpty(payload.text) ?? nonEmpty(payload.headerText)
    let textMuted = nonEmpty(payload.chatColors?["textMuted"]) ?? nonEmpty(payload.textMuted)
    let ink = nonEmpty(payload.listText) ?? text
    let muted = nonEmpty(payload.listTextMuted) ?? textMuted
    let railInk = nonEmpty(payload.headerText) ?? text
    let link = nonEmpty(payload.chatColors?["link"]) ?? nonEmpty(payload.accentStrong)
    if let surface { values["surface"] = surface }
    if let text { values["text"] = text }
    if let textMuted { values["textMuted"] = textMuted }
    if let link { values["link"] = link }
    if let list { values["list"] = list }
    if let ink { values["ink"] = ink }
    if let muted { values["muted"] = muted }
    if let rail { values["rail"] = rail }
    if let railInk { values["railInk"] = railInk }
    if let accent = nonEmpty(payload.accent) { values["accent"] = accent }
    if let onAccent = nonEmpty(payload.onAccent) { values["onAccent"] = onAccent }
    if let focused = payload.focusModeEnabled { values["focus"] = focused ? "true" : "false" }
    return values
  }

  func saveStartupTabs(_ json: String) {
    defaults.set(json, forKey: Self.tabsDefaultsKey)
  }

  func readStartupTabs() -> String? {
    defaults.string(forKey: Self.tabsDefaultsKey)
  }

  private func ensureDirectory(_ fileManager: FileManager) throws {
    if !fileManager.fileExists(atPath: directory.path) {
      try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    var mutableURL = directory
    try? mutableURL.setResourceValues(values)
  }

  private func writeProtected(_ data: Data, to url: URL) throws {
    #if os(iOS)
    try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try data.write(to: url, options: .atomic)
    #endif
  }

  private func pruneOldScopes(_ fileManager: FileManager) {
    guard let urls = try? fileManager.contentsOfDirectory(
      at: directory, includingPropertiesForKeys: [.contentModificationDateKey], options: .skipsHiddenFiles
    ) else { return }
    let scopes = urls.filter { $0.lastPathComponent.hasPrefix("scope-") }
    guard scopes.count > Self.maxScopeFiles else { return }
    let ordered = scopes.sorted { lhs, rhs in
      let leftDate = (try? lhs.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)
        ?? .distantPast
      let rightDate = (try? rhs.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)
        ?? .distantPast
      return leftDate > rightDate
    }
    for obsolete in ordered.dropFirst(Self.maxScopeFiles) {
      try? fileManager.removeItem(at: obsolete)
    }
  }

  private func scopeFileURL(
    endpoint: String, userID: String, organizationID: String, teamID: String
  ) -> URL {
    let key = [endpoint, userID, organizationID, teamID].joined(separator: "\u{1f}")
    return directory.appendingPathComponent("scope-" + Self.digest(key) + ".json")
  }

  private func lastFileURL(endpoint: String) -> URL {
    directory.appendingPathComponent("last-" + Self.digest(endpoint) + ".json")
  }

  private static func digest(_ text: String) -> String {
    let hash = SHA256.hash(data: Data(text.utf8))
    return hash.prefix(16).map { String(format: "%02x", $0) }.joined()
  }
}

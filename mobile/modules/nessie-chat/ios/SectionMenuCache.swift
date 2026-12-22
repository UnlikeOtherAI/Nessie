import CryptoKit
import Foundation

/// One tab's list as it was last drawn, with the header above it.
struct CachedSection: Codable, Equatable {
  let savedAt: TimeInterval
  var menu: MenuColumn
  var bar: StackBar?
}

/// The lists the page draws for the tabs (Clients, Projects, Admin and the others), kept on the
/// device so a tab shows its rows the moment it is chosen. They are display rows only: titles,
/// marks, counts and where each leads. The page's own rows replace them when they arrive, and
/// signing out removes them with the rest of the cached home. What the tabs the app draws itself last
/// read is kept beside them, in the same way.
final class SectionMenuCache: @unchecked Sendable {
  private struct Stored: Codable {
    let version: Int
    let scope: CachedHomeScope
    var sections: [String: CachedSection]
    var reads: [String: CachedRead]?
  }

  private struct CachedRead: Codable {
    let savedAt: TimeInterval
    let body: Data
  }

  static let shared = SectionMenuCache()
  static let currentVersion = 1
  static let maxAge: TimeInterval = 7 * 24 * 60 * 60
  private static let maxScopeFiles = 8

  private let directory: URL
  private let queue = DispatchQueue(label: "works.nessie.section-menu-cache", qos: .utility)
  private let lock = NSLock()
  private var loaded: Stored?

  init(directory: URL? = nil) {
    let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    self.directory = directory ?? base.appendingPathComponent("nessie-section-menus", isDirectory: true)
  }

  func section(_ address: String, scope: CachedHomeScope, now: Date = Date()) -> CachedSection? {
    lock.lock()
    defer { lock.unlock() }
    guard let found = stored(scope).sections[address], isFresh(found.savedAt, now) else { return nil }
    return found.menu.entries.isEmpty ? nil : found
  }

  /// What a tab's own screen last read.
  func read(_ address: String, scope: CachedHomeScope, now: Date = Date()) -> Data? {
    lock.lock()
    defer { lock.unlock() }
    return stored(scope).reads?[address].flatMap { isFresh($0.savedAt, now) ? $0.body : nil }
  }

  private func isFresh(_ savedAt: TimeInterval, _ now: Date) -> Bool {
    let age = now.timeIntervalSince1970 - savedAt
    return age > -60 && age < Self.maxAge
  }

  /// Keep what a tab shows. A missing part leaves the one already kept.
  func save(
    _ address: String, scope: CachedHomeScope, menu: MenuColumn? = nil, bar: StackBar? = nil, now: Date = Date()
  ) {
    guard isKnown(scope) else { return }
    lock.lock()
    var next = stored(scope)
    let previous = next.sections[address]
    guard let rows = menu?.forDisplay ?? previous?.menu, !rows.entries.isEmpty else {
      lock.unlock()
      return
    }
    let header = bar ?? previous?.bar
    let unchanged = previous?.menu == rows && previous?.bar == header
    next.sections[address] = CachedSection(savedAt: now.timeIntervalSince1970, menu: rows, bar: header)
    loaded = next
    lock.unlock()
    if unchanged, let previous, now.timeIntervalSince1970 - previous.savedAt < 60 * 60 { return }
    queue.async { [self] in write(next) }
  }

  func save(_ address: String, scope: CachedHomeScope, read body: Data, now: Date = Date()) {
    guard isKnown(scope) else { return }
    lock.lock()
    var next = stored(scope)
    let previous = next.reads?[address]
    if let previous, previous.body == body, now.timeIntervalSince1970 - previous.savedAt < 60 * 60 {
      lock.unlock()
      return
    }
    next.reads = (next.reads ?? [:]).merging(
      [address: CachedRead(savedAt: now.timeIntervalSince1970, body: body)]) { _, new in new }
    loaded = next
    lock.unlock()
    queue.async { [self] in write(next) }
  }

  private func isKnown(_ scope: CachedHomeScope) -> Bool {
    !scope.endpoint.isEmpty && !scope.userID.isEmpty && !scope.teamID.isEmpty
  }

  func clearAll() {
    lock.lock()
    loaded = nil
    lock.unlock()
    queue.sync { try? FileManager.default.removeItem(at: directory) }
  }

  /// Wait for what was saved to reach the disk.
  func flush() { queue.sync {} }

  /// The rows of one team at a time are held in memory; the lock is the caller's.
  private func stored(_ scope: CachedHomeScope) -> Stored {
    if let loaded, loaded.scope == scope { return loaded }
    let found = (try? Data(contentsOf: file(scope)))
      .flatMap { try? JSONDecoder().decode(Stored.self, from: $0) }
      .flatMap { $0.version == Self.currentVersion && $0.scope == scope ? $0 : nil }
    let next = found ?? Stored(version: Self.currentVersion, scope: scope, sections: [:])
    loaded = next
    return next
  }

  private func write(_ next: Stored) {
    // Keeping rows is best effort. It never fails the list on screen.
    let files = FileManager.default
    guard let data = try? JSONEncoder().encode(next) else { return }
    if !files.fileExists(atPath: directory.path) {
      try? files.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    var folder = directory
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? folder.setResourceValues(values)
    #if os(iOS)
    try? data.write(to: file(next.scope), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    #else
    try? data.write(to: file(next.scope), options: .atomic)
    #endif
    prune(files)
  }

  private func prune(_ files: FileManager) {
    guard let urls = try? files.contentsOfDirectory(
      at: directory, includingPropertiesForKeys: [.contentModificationDateKey], options: .skipsHiddenFiles
    ), urls.count > Self.maxScopeFiles else { return }
    func modified(_ url: URL) -> Date {
      (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }
    for old in urls.sorted(by: { modified($0) > modified($1) }).dropFirst(Self.maxScopeFiles) {
      try? files.removeItem(at: old)
    }
  }

  private func file(_ scope: CachedHomeScope) -> URL {
    let key = [scope.endpoint, scope.userID, scope.organizationID, scope.teamID].joined(separator: "\u{1f}")
    let digest = SHA256.hash(data: Data(key.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
    return directory.appendingPathComponent("sections-" + digest + ".json")
  }
}

extension MenuColumn {
  /// False while part of the list is still being read, or could not be.
  var isSettled: Bool { !entries.contains { $0.kind == "status" || $0.kind == "error" } }

  /// What each row is, whoever publishes it. Ids are new with every publisher, so a row is told by where
  /// it leads or what it says, and by its place among rows that read alike.
  var identities: [String] {
    var seen: [String: Int] = [:]
    return entries.map { entry in
      let row = [entry.kind, String(entry.depth), entry.address ?? entry.title].joined(separator: "\u{1f}")
      let place = seen[row, default: 0]
      seen[row] = place + 1
      return row + "\u{1f}" + String(place)
    }
  }

  /// Which groups stand open.
  var openGroups: [String] {
    zip(identities, entries).compactMap { identity, entry in entry.expanded == true ? identity : nil }
  }

  /// True when rows of `earlier` are missing here.
  func lacksRows(of earlier: MenuColumn) -> Bool { !Set(earlier.identities).isSubset(of: identities) }

  /// The rows without what only the page can vouch for: the selection, who is around, and the
  /// actions that change something.
  var forDisplay: MenuColumn {
    MenuColumn(id: id, label: label, entries: entries.map { entry in
      MenuEntry(
        id: entry.id, kind: entry.kind, address: entry.address.flatMap { SectionAddress.isSafe($0) ? $0 : nil },
        depth: entry.depth, title: entry.title, hint: entry.hint, count: entry.count, countLabel: entry.countLabel,
        unread: entry.unread, unreadLabel: entry.unreadLabel, badge: entry.badge, badgeLabel: entry.badgeLabel,
        icon: entry.icon, avatar: entry.avatar, glyph: entry.glyph, expanded: entry.expanded, selected: nil,
        ancestor: nil, emphasized: entry.emphasized, starred: entry.starred, presence: nil,
        accessories: entry.accessories, commands: entry.commands, context: nil, reorder: nil, reorderGroup: nil)
    })
  }

  /// The command on these rows that does what `id` did on `earlier`: the same control of the same
  /// row, counted among rows that read alike. Every publisher names its commands anew.
  func command(matching id: String, on earlier: MenuColumn) -> String? {
    func alike(_ left: MenuEntry, _ right: MenuEntry) -> Bool {
      left.kind == right.kind && left.depth == right.depth && left.title == right.title
        && left.address == right.address
    }
    guard let index = earlier.entries.firstIndex(where: { entry in entry.commands.contains { $0.id == id } }) else {
      return nil
    }
    let row = earlier.entries[index]
    let place = earlier.entries[..<index].filter { alike($0, row) }.count
    let rows = entries.filter { alike($0, row) }
    guard rows.indices.contains(place), let command = row.commands.first(where: { $0.id == id }) else { return nil }
    let twin = rows[place].commands.first { $0.role == command.role && $0.label == command.label }
      ?? (command.role == "select" ? rows[place].commands.first { $0.role == "select" } : nil)
    return twin.flatMap { $0.disabled ? nil : $0.id }
  }
}

/// The addresses the tabs open, told apart without knowing the page's routes.
enum SectionAddress {
  /// Tabs whose first screen on a phone is a list the page draws.
  static let lists: Set<String> = ["/comms", "/projects", "/dev", "/admin"]
  static let all: Set<String> = lists.union([
    "/channels", "/settings", "/finance", "/knowledge-base", "/tables", "/search"
  ])

  static func isSafe(_ value: String) -> Bool {
    value.hasPrefix("/") && !value.hasPrefix("//") && !value.contains("\\")
      && !value.unicodeScalars.contains { $0.value < 0x20 || $0.value == 0x7f }
  }

  /// `/projects/?sort=name` → `/projects`.
  static func path(_ address: String) -> String {
    let clean = address.prefix { $0 != "?" && $0 != "#" }
    return clean.count > 1 && clean.hasSuffix("/") ? String(clean.dropLast()) : String(clean)
  }

  static func isRoot(_ address: String) -> Bool { all.contains(path(address)) }

  static func contains(_ address: String, in section: String) -> Bool {
    let page = path(address)
    let root = path(section)
    return page == root || page.hasPrefix(root + "/")
  }
}

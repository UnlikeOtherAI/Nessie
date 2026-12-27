import Foundation
import NessieChat

/// Owns screen bearer admittance (`NessieChatHost.admit/retire`), iOS stack message publishing
/// (`IOS_KEPT_TABS = 2`), shell chrome presentation state, and recent channel names for iPad columns.
@MainActor
public final class StackCoordinator {
  public static let homeScreenKey = "screen-home"
  public static let listScreenKey = "screen-list"
  private static let keptTabsLimit = 2

  public struct Admittance {
    public let key: String
    public let path: String
    public let intent: String?
  }

  private struct Admitted {
    let key: String
    let path: String
    let intent: String?
    let owner: String
    let token: String
    let teams: String
    let browser: String?
  }

  private let config: AppConfig
  private let copy: CopyStore
  private var openGrants: [String: Admitted] = [:]
  private var replacedOwners: [String] = []
  private var grantGeneration = ""
  private var lastKeptReads = ""
  private var releaseTask: Task<Void, Never>?

  private var recentTabs: [String] = []
  private var recentTabsGeneration = ""
  private var sentMessages: [String: String] = [:]
  private var publishedGeneration = ""
  private var answeredRequest = 0
  private var backgrounded = false

  private var recentChannelNames: [String: String?] = [:]
  private var recentNamesGeneration = ""
  private var loadingRecentNames = false

  public init(config: AppConfig, copy: CopyStore) {
    self.config = config
    self.copy = copy
  }

  public func owner(for key: String) -> String? { openGrants[key]?.owner }

  public func visitKey(forOwner owner: String) -> String? {
    openGrants.values.first(where: { $0.owner == owner })?.key
  }

  public func answer(request: Int) {
    answeredRequest = max(answeredRequest, request)
  }

  public func setForeground(_ foreground: Bool) {
    backgrounded = !foreground
  }

  public func trimMemory(background: Bool, activeTab: String) {
    backgrounded = background
    recentTabs = activeTab.isEmpty ? [] : [activeTab]
  }

  public func showCachedHome() {
    let payload = JSONStringify.object(["t": "cachedHome", "endpoint": config.apiOrigin])
    NessieChatHost.stackMessage(payload)
  }

  public func leave(clearCached: Bool) {
    releaseTask?.cancel()
    releaseTask = nil
    if !grantGeneration.isEmpty {
      openGrants.removeAll()
      replacedOwners.removeAll()
      NessieChatHost.retireScope(grantGeneration)
      grantGeneration = ""
    }
    NessieChatHost.retire("")
    keepReads(me: nil)
    sentMessages.removeAll()
    publishedGeneration = ""
    recentTabs.removeAll()
    NessieChatHost.stackMessage(JSONStringify.object(["t": "reset", "clearCached": clearCached]))
  }

  public func needed(for state: NavState) -> (screens: [Admittance], menus: [MenuSlot]) {
    let visits = hydrated(state)
    let besideList = state.layout.besideList
    var screens: [Admittance] = visits.compactMap { entry in
      guard kind(of: entry, besideList: state.layout.besideIn(tab: entry.tab)) == "page" else { return nil }
      return Admittance(key: entry.key, path: entry.address, intent: nil)
    }
    let hasChannels = state.tabs.contains(where: { $0.key == "channels" })
    if hasChannels && (besideList || visits.contains(where: { kind(of: $0, besideList: false) == "home" })) {
      screens.append(Admittance(key: Self.homeScreenKey, path: "/channels-home", intent: nil))
    }
    let padList = (besideList && !backgrounded) ? Self.padList(of: state) : nil
    if let listPath = padList?.path {
      screens.append(Admittance(key: Self.listScreenKey, path: listPath, intent: nil))
    }
    if let sheet = state.sheet {
      screens.append(Admittance(key: sheet.key, path: sheet.address, intent: nil))
    }
    var menuSet: [MenuSlot] = []
    for entry in visits where kind(of: entry, besideList: state.layout.besideIn(tab: entry.tab)) == "menu" {
      if let slot = MenuSlot.of(ScreenBarRoutes.normalizePathname(entry.address)), !menuSet.contains(slot) {
        menuSet.append(slot)
      }
    }
    if let slot = padList?.slot, !menuSet.contains(slot) { menuSet.append(slot) }
    if !backgrounded, let col = clientsColumn(of: state), !menuSet.contains(col) { menuSet.append(col) }
    return (screens, menuSet)
  }

  public func admit(
    session: SignedInSession, wanted: [Admittance], browserClientID: String?
  ) {
    if !grantGeneration.isEmpty && grantGeneration != session.generation {
      openGrants.removeAll()
      replacedOwners.removeAll()
      NessieChatHost.retireScope(grantGeneration)
    }
    grantGeneration = session.generation
    keepReads(me: session.me)
    let teams = TeamDirectory.grantTeamsJSON(
      from: session.me, scope: config.teamInterface, unnamed: copy.nav("bar.team")
    )
    for item in wanted {
      if let current = openGrants[item.key],
         current.path == item.path,
         current.intent == item.intent,
         current.token == session.token,
         current.teams == teams,
         current.browser == browserClientID {
        continue
      }
      let existing = openGrants[item.key]
      let owner = (existing?.path == item.path) ? (existing?.owner ?? UUID().uuidString.lowercased())
        : UUID().uuidString.lowercased()
      guard handGrant(
        session: session, owner: owner, path: item.path,
        teams: teams, browser: browserClientID, intent: item.intent
      ) else { continue }
      if let existing, existing.owner != owner { replacedOwners.append(existing.owner) }
      openGrants[item.key] = Admitted(
        key: item.key, path: item.path, intent: item.intent,
        owner: owner, token: session.token, teams: teams, browser: browserClientID
      )
    }
  }

  public func scheduleRelease(keeping keys: @escaping () -> Set<String>, immediate: Bool = false) {
    if immediate {
      releaseTask?.cancel()
      releaseTask = nil
      releaseClosed(keeping: keys())
      return
    }
    guard releaseTask == nil else { return }
    releaseTask = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(500))
      guard let self, !Task.isCancelled else { return }
      self.releaseTask = nil
      self.releaseClosed(keeping: keys())
    }
  }

  private func releaseClosed(keeping keep: Set<String>) {
    let stale = replacedOwners
    replacedOwners.removeAll()
    for owner in stale { NessieChatHost.retire(owner) }
    for (key, entry) in openGrants where !keep.contains(key) {
      openGrants.removeValue(forKey: key)
      NessieChatHost.retire(entry.owner)
    }
  }

  public func present(
    state: NavState,
    sections: SectionsConfig,
    teamName: String?,
    badges: [String: Int],
    offers: CreationOffers,
    history: NavHistory,
    menuForSlot: (MenuSlot) -> DrawnMenu?,
    fetchChannels: (() async -> JSONValue?)? = nil,
    onRecentNamesLoaded: (() -> Void)? = nil
  ) {
    if state.generation != publishedGeneration {
      sentMessages.removeAll()
      publishedGeneration = state.generation
    }
    if let homeOwner = owner(for: Self.homeScreenKey) {
      tell("home", dict: ["t": "home", "owner": homeOwner, "generation": state.generation])
    }
    let needs = needed(for: state)
    let clientsCol = backgrounded ? nil : clientsColumn(of: state)
    for slot in needs.menus {
      guard let menu = menuForSlot(slot) else { continue }
      let own = state.layout.besideList || slot == clientsCol
      let version = "\(menu.revision) \(own)"
      if sentMessages["menu\(slot.rawValue)"] != version {
        sentMessages["menu\(slot.rawValue)"] = version
        let payload = MenuMessageEnvelope(
          t: "menu", owner: slot.rawValue, generation: state.generation,
          revision: menu.revision, model: menu.model, own: own
        )
        NessieChatHost.stackMessage(JSONStringify.encode(payload))
      }
    }
    if state.layout.besideList {
      tellColumns(
        state: state, sections: sections, teamName: teamName, badges: badges, offers: offers,
        history: history, fetchChannels: fetchChannels, onRecentNamesLoaded: onRecentNamesLoaded
      )
    } else if clientsCol != nil {
      tellColumnBar(title: copy.nav("tabs.comms"), teamName: teamName)
    }
    tellStack(state: state, teamName: teamName, clientsSplit: clientsCol != nil)
  }

}

extension StackCoordinator {
  private func tellStack(state: NavState, teamName: String?, clientsSplit: Bool) {
    let live = hydrated(state)
    let liveKeys = Set(live.map(\.key))
    let entries: [StackEntryPayload] = state.stack().enumerated().map { index, entry in
      let entryKind = kind(of: entry, besideList: state.layout.besideIn(tab: entry.tab))
      guard liveKeys.contains(entry.key) else {
        return StackEntryPayload(
          kind: "deferred", key: entry.key, address: entry.address, owner: nil, title: nil, message: nil, bar: nil
        )
      }
      if entryKind == "home" || entryKind == "floor" {
        return StackEntryPayload(
          kind: entryKind, key: entry.key, address: entry.address, owner: nil, title: nil, message: nil, bar: nil
        )
      }
      if entryKind == "menu", let slot = MenuSlot.of(ScreenBarRoutes.normalizePathname(entry.address)) {
        return StackEntryPayload(
          kind: "menu", key: entry.key, address: entry.address, owner: slot.rawValue, title: nil, message: nil,
          bar: menuBar(title: menuTitle(for: slot), teamName: teamName, isRoot: index == 0)
        )
      }
      if entryKind == "page", let screenOwner = owner(for: entry.key) {
        return StackEntryPayload(
          kind: "page", key: entry.key, address: entry.address, owner: screenOwner, title: nil, message: nil, bar: nil
        )
      }
      return StackEntryPayload(
        kind: "missing", key: entry.key, address: entry.address, owner: nil,
        title: copy.nav("missing.title"), message: copy.nav("missing.message"), bar: nil
      )
    }
    let payload = StackHistoryEnvelope(
      t: "stack", answered: answeredRequest, generation: state.generation, tab: state.selected,
      entries: entries, live: live.map(\.key), clientsSplit: clientsSplit ? true : nil
    )
    tellEncoded("stack", payload)
  }

  private func tellColumns(
    state: NavState,
    sections: SectionsConfig,
    teamName: String?,
    badges: [String: Int],
    offers: CreationOffers,
    history: NavHistory,
    fetchChannels: (() async -> JSONValue?)?,
    onRecentNamesLoaded: (() -> Void)?
  ) {
    let pad = Self.padList(of: state)
    let listOwner = pad.path != nil ? owner(for: Self.listScreenKey) : nil
    var listDict: [String: Any] = ["t": "list", "generation": state.generation]
    listDict["section"] = pad.section ?? NSNull()
    if let listOwner { listDict["owner"] = listOwner }
    tell("list", dict: listDict)

    let sectionItems = sections.tabs.map { tab in
      StackSectionPayload(key: tab.key, title: tab.title, symbol: tab.sfSymbol, badge: max(0, badges[tab.key] ?? 0))
    }
    var actionIDs = ["message", "channel"]
    if offers.project { actionIDs.append("project") }
    if offers.agent { actionIDs.append("agent") }
    if offers.ticket { actionIDs.append("ticket") }
    let symbols: [String: String] = [
      "message": "square.and.pencil", "project": "folder.badge.plus",
      "channel": "number", "agent": "sparkles", "ticket": "ticket",
    ]
    let creations = actionIDs.map { id in
      StackCreationPayload(id: id, label: copy.native("creation.\(id)"), symbol: symbols[id] ?? "plus")
    }
    tellEncoded("sections", SectionsEnvelope(
      t: "sections",
      selected: sections.tabs.first(where: { $0.key == state.selected })?.key,
      items: sectionItems,
      creation: creations,
      creationLabel: copy.native("creation.openMenu")
    ))

    let title = pad.slot.map(menuTitle) ?? sections.tabs.first(where: { $0.key == state.selected })?.title ?? ""
    tellColumnBar(title: title, teamName: teamName)

    if state.generation != recentNamesGeneration {
      recentNamesGeneration = state.generation
      recentChannelNames.removeAll()
      loadingRecentNames = false
    }
    if history.recent.contains(where: { recentChannelNames[$0] == nil }),
       !loadingRecentNames, let fetchChannels {
      loadingRecentNames = true
      let gen = state.generation
      let wanted = history.recent
      Task { [weak self] in
        let data = await fetchChannels()
        guard let self, self.recentNamesGeneration == gen else { return }
        for id in wanted { self.recentChannelNames[id] = nil }
        for row in data?.arrayValue ?? [] {
          let title = row["type"].text == "dm" ? "" : row["label"].text
          self.recentChannelNames[row["id"].text] = title.isEmpty ? nil : title
        }
        self.loadingRecentNames = false
        onRecentNamesLoaded?()
      }
    }
    let places: [HistoryPlacePayload] = history.recent.compactMap { id in
      guard let maybeTitle = recentChannelNames[id], let title = maybeTitle, !title.isEmpty else { return nil }
      return HistoryPlacePayload(id: id, title: title)
    }
    let chrome = HistoryChromePayload(
      canBack: history.canBack, canForward: history.canForward,
      back: copy.nav("history.back"), forward: copy.nav("history.forward"),
      recent: copy.nav("history.recent"), noRecent: copy.nav("history.noRecent"),
      help: copy.nav("history.help"), places: places
    )
    tellEncoded("history", HistoryEnvelope(t: "history", history: chrome))
  }

  private func tellColumnBar(title: String, teamName: String?) {
    tellEncoded("bar", BarEnvelope(t: "bar", bar: menuBar(title: title, teamName: teamName, isRoot: true)))
  }

  private func menuBar(title: String, teamName: String?, isRoot: Bool) -> StackBarPayload {
    StackBarPayload(
      title: title,
      leading: isRoot ? "team" : "back",
      teamLabel: teamName ?? copy.nav("bar.team"),
      accountLabel: copy.nav("bar.account")
    )
  }

  private func menuTitle(for slot: MenuSlot) -> String {
    switch slot {
    case .comms: return copy.nav("tabs.comms")
    case .dev: return copy.nav("tabs.dev")
    case .admin: return copy.nav("tabs.admin")
    case .settings: return copy.nav("list.settings")
    }
  }

  private func tell(_ kind: String, dict: [String: Any]) {
    let encoded = JSONStringify.object(dict)
    guard sentMessages[kind] != encoded else { return }
    sentMessages[kind] = encoded
    NessieChatHost.stackMessage(encoded)
  }

  private func tellEncoded<T: Encodable>(_ kind: String, _ payload: T) {
    let encoded = JSONStringify.encode(payload)
    guard sentMessages[kind] != encoded else { return }
    sentMessages[kind] = encoded
    NessieChatHost.stackMessage(encoded)
  }

  private func hydrated(_ state: NavState) -> [NavEntry] {
    if backgrounded {
      recentTabs = state.selected.isEmpty ? [] : [state.selected]
      return Array(state.stack().suffix(1))
    }
    if state.generation != recentTabsGeneration {
      recentTabsGeneration = state.generation
      recentTabs = []
    }
    let validKeys = Set(state.tabs.map(\.key))
    let combined = [state.selected] + recentTabs.filter { $0 != state.selected }
    recentTabs = Array(combined.filter { validKeys.contains($0) }.prefix(Self.keptTabsLimit))
    return recentTabs.flatMap { tab in
      Array(state.stack(for: tab).suffix(tab == state.selected ? 2 : 1))
    }
  }

  private func kind(of entry: NavEntry, besideList: Bool) -> String {
    if entry.missing { return "missing" }
    if ScreenBarRoutes.normalizePathname(entry.address) == "/channels" {
      return besideList ? "floor" : "home"
    }
    return entry.presenter == .menu ? "menu" : "page"
  }

  private func clientsColumn(of state: NavState) -> MenuSlot? {
    !state.layout.besideList && state.layout.besideIn(tab: state.selected) ? .comms : nil
  }

  public static func padList(of state: NavState) -> (section: String?, slot: MenuSlot?, path: String?) {
    if ScreenBarRoutes.normalizePathname(state.top?.address ?? "").hasPrefix("/settings/") {
      return ("settings", .settings, nil)
    }
    let section = state.selected.hasPrefix("project:") ? "projects" : state.selected
    if section == "channels" { return (section, nil, nil) }
    if section == "projects" { return (section, nil, "/projects") }
    if section == "finance" { return (section, nil, "/finance") }
    if let slot = MenuSlot.of("/" + section) { return (section, slot, nil) }
    return (nil, nil, nil)
  }

  private func keepReads(me: MeResponse?) {
    let userID = me?.userID ?? ""
    let teams = me.map(TeamDirectory.heldTeams) ?? []
    let pairs = teams.map { "\($0["organizationId"] ?? ""):\($0["teamId"] ?? "")" }.sorted()
    let key = userID + "|" + pairs.joined(separator: ",")
    guard key != lastKeptReads else { return }
    lastKeptReads = key
    NessieChatHost.keepReads(origin: config.apiOrigin, user: userID, teams: teams)
  }

  private func handGrant(
    session: SignedInSession, owner: String, path: String,
    teams: String, browser: String?, intent: String?
  ) -> Bool {
    guard !session.token.isEmpty, !session.me.userID.isEmpty,
          !session.me.teamID.isEmpty, !session.me.organizationID.isEmpty else { return false }
    var grant: [String: String] = [
      "owner": owner,
      "path": path,
      "generation": session.generation,
      "token": session.token,
      "userId": session.me.userID,
      "teamId": session.me.teamID,
      "organizationId": session.me.organizationID,
      "teams": teams,
      "adminOrigin": config.adminOrigin,
      "messageLinkEntry": config.adminDocumentURL("/login").absoluteString,
      "teamGoogleReviewURL": config.adminDocumentURL("/settings/google?reviewChannel=team").absoluteString,
    ]
    if let intent, !intent.isEmpty { grant["intent"] = intent }
    if let highlight = ScreenBarRoutes.messageIn(path) { grant["highlightMessageId"] = highlight }
    if let browser, !browser.isEmpty { grant["nativeBrowserClientId"] = browser }
    NessieChatHost.admit(grant, origin: config.apiOrigin)
    return true
  }
}

private struct MenuMessageEnvelope: Encodable {
  let t, owner, generation: String
  let revision: Int
  let model: MenuColumnModel
  let own: Bool
}

private struct StackHistoryEnvelope: Encodable {
  let t: String
  let answered: Int
  let generation, tab: String
  let entries: [StackEntryPayload]
  let live: [String]
  let clientsSplit: Bool?
}

private struct SectionsEnvelope: Encodable {
  let t: String
  let selected: String?
  let items: [StackSectionPayload]
  let creation: [StackCreationPayload]
  let creationLabel: String
}

private struct BarEnvelope: Encodable {
  let t: String
  let bar: StackBarPayload
}

private struct HistoryEnvelope: Encodable {
  let t: String
  let history: HistoryChromePayload
}

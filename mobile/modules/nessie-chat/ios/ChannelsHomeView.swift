import Combine
import Network
import SwiftUI

/// The Channels tab's data, live: one read of everything the menu shows, refreshed
/// over the home's own event stream and whenever the app comes back.
@MainActor
final class ChannelsHomeStore: ObservableObject {
  @Published private(set) var data: ChannelsHomeData?
  @Published private(set) var menu: ChannelsHomeMenu?
  @Published private(set) var problem: String?
  @Published private(set) var recents: [RecentChannel] = []
  @Published private(set) var api: ChatAPI?
  @Published private(set) var cachedBar: ChannelsHomeData.Bar?
  @Published var collapsed: Set<String> = [] {
    didSet {
      saveCollapsed()
      compose()
    }
  }
  @Published var expandedInbox: Set<String> = [] {
    didSet {
      saveExpandedInbox()
      compose()
    }
  }
  /// What the menu column draws; each composition is a new revision.
  let column = MenuColumnState()
  private(set) var cachedScope: (endpoint: String, userID: String, organizationID: String, teamID: String)
  var pendingDestination: ChannelsHomeData.Destination?
  var pendingWebPath: String?
  private var pages: [String: ChatAPI] = [:]
  private var events: Task<Void, Never>?
  private var readiness: Task<Void, Never>?
  private var peoplePresence: Task<Void, Never>?
  private var availabilityExpiry: Task<Void, Never>?
  private var credentialObserver: AnyCancellable?
  private var mailMutationObserver: NSObjectProtocol?
  private var availabilityRequest = UUID()
  private var candidateIDs: Set<String> = []
  private var mailOrder: [String] = []
  private var lastEventID = ""
  private var retryDelay: Duration = .seconds(1)
  private var pending: Task<Void, Never>?

  init(api: ChatAPI) {
    self.api = api
    cachedScope = (api.endpoint.absoluteString, api.userID, api.drafts.scope.organization, api.teamID)
    mailOrder = UserDefaults.standard.stringArray(forKey: "nessie.channels.mailOrder." + [api.userID, api.drafts.scope.organization, api.teamID].joined(separator: ":")) ?? []
    data = api.cachedHome
    if !mailOrder.isEmpty { data?.mailOrder = mailOrder }
    candidateIDs = Set(data?.availabilityCandidates.map(\.id) ?? [])
    collapsed = Set(UserDefaults.standard.stringArray(forKey: "nessie.channels.collapsed." + scope) ?? [])
    expandedInbox = Set(UserDefaults.standard.stringArray(forKey: "nessie.channels.expandedInbox." + scope) ?? [])
    recents = readRecents()
    observeCredentials(of: api)
    if data != nil {
      compose()
    } else if let disk = ChannelsHomeCache.shared.load(
      endpoint: cachedScope.endpoint, userID: cachedScope.userID,
      organizationID: cachedScope.organizationID, teamID: cachedScope.teamID
    ) {
      applyCached(disk)
    }
  }

  init(cached: CachedChannelsHome) {
    self.api = nil
    cachedScope = (cached.endpoint, cached.userID, cached.organizationID, cached.teamID)
    mailOrder = UserDefaults.standard.stringArray(forKey: "nessie.channels.mailOrder." + cached.scope) ?? []
    collapsed = Set(UserDefaults.standard.stringArray(forKey: "nessie.channels.collapsed." + cached.scope) ?? [])
    expandedInbox = Set(UserDefaults.standard.stringArray(forKey: "nessie.channels.expandedInbox." + cached.scope) ?? [])
    recents = readRecents()
    applyCached(cached)
  }

  private func applyCached(_ cached: CachedChannelsHome) {
    cachedBar = cached.bar.toBar()
    let restored = cached.toChannelsHomeMenu()
    menu = restored
    column.snapshot = MenuColumnSnapshot(revision: (column.snapshot?.revision ?? 0) + 1, model: restored.column)
  }

  private func observeCredentials(of liveAPI: ChatAPI) {
    credentialObserver = liveAPI.$credentialRevision.dropFirst().sink { [weak self] _ in
      Task { @MainActor in
        if self?.problem != nil { self?.scheduleReload(after: .zero) }
      }
    }
  }

  func attach(api: ChatAPI) {
    self.api = api
    cachedScope = (api.endpoint.absoluteString, api.userID, api.drafts.scope.organization, api.teamID)
    observeCredentials(of: api)
  }

  private var scope: String {
    [cachedScope.userID, cachedScope.organizationID, cachedScope.teamID].joined(separator: ":")
  }

  func page(_ path: String) -> ChatAPI? {
    guard let api, api.isActive else { return nil }
    if let page = pages[path], page.isActive { return page }
    let page = api.childPage(path)
    pages[path] = page
    return page
  }

  func released(keeping paths: [String]) {
    for (key, page) in pages where !paths.contains(key) {
      page.retire()
      pages.removeValue(forKey: key)
    }
  }

  func start() async {
    guard let api, api.isActive else { return }
    if mailMutationObserver == nil {
      mailMutationObserver = NotificationCenter.default.addObserver(
        forName: .nessieMailDidMutate, object: nil, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in self?.scheduleReload(after: .milliseconds(150)) }
      }
    }
    await reload()
    if !Task.isCancelled {
      listen()
      watchReadiness()
      await refreshExpandedMailFolders()
    }
  }

  /// What changes without a message: who is online, read again every 20 seconds as the web polls
  /// it, and whether each local agent's computer answers, every half minute, which is how long
  /// an answer stays valid. Both are also read when the person pulls the list down.
  private func watchReadiness() {
    guard readiness == nil else { return }
    readiness = Task { [weak self] in
      while !Task.isCancelled {
        guard let self, self.api?.isActive == true else { return }
        await self.readReadiness()
        try? await Task.sleep(for: .seconds(30))
      }
    }
    peoplePresence = Task { [weak self] in
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(20)) } catch { return }
        guard let self, self.api?.isActive == true else { return }
        await self.readPresence()
      }
    }
  }

  func readLive() async {
    async let people: Void = readPresence()
    await readReadiness()
    await people
  }

  private func readPresence() async {
    guard let api, api.isActive, !Task.isCancelled, data != nil,
      let list = try? await api.get("/api/v1/identity/presence") else { return }
    let next = ChannelsHomeData.presenceByUser(list)
    guard api.isActive, !Task.isCancelled, data != nil, data?.presence != next else { return }
    data?.presence = next
    compose()
  }

  private func readReadiness() async {
    let request = UUID()
    availabilityRequest = request
    guard let api, api.isActive, let agents = data?.availabilityCandidates else { return }
    // Publish each small batch as it arrives, including the rows past the first screen.
    let batchSize = 6
    for start in stride(from: 0, to: agents.count, by: batchSize) {
      guard api.isActive, !Task.isCancelled, request == availabilityRequest else { return }
      let batch = agents[start..<min(start + batchSize, agents.count)]
      let answers = await withTaskGroup(of: (String, ChannelsHomeData.Availability?).self) { group in
        for agent in batch {
          group.addTask { [api] in (agent.id, await ChannelsHomeData.readAvailability(of: agent, api)) }
        }
        var answers: [(String, ChannelsHomeData.Availability?)] = []
        for await answer in group { answers.append(answer) }
        return answers
      }
      guard api.isActive, !Task.isCancelled, request == availabilityRequest, var current = data else { return }
      for (id, answer) in answers where candidateIDs.contains(id) { current.availability[id] = answer }
      if current.availability != data?.availability {
        data = current
        api.cachedHome = current
        compose()
      }
    }
  }

  /// Mark what is waiting read, then read the home again so every count follows.
  func markRead(_ scope: HomeReadScope) async {
    guard let api, api.isActive else { return }
    UISelectionFeedbackGenerator().selectionChanged()
    data?.applyOptimisticMarkRead(scope)
    if let current = data { api.cachedHome = current }
    compose()
    switch scope {
    case .threads:
      _ = try? await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", ["scope": "threads"])
    case .inboxProject(let projectID):
      _ = try? await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", ["scope": "project", "projectId": projectID])
    case .inboxDirect:
      _ = try? await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", ["scope": "direct"])
    case .inboxShared:
      _ = try? await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", ["scope": "shared"])
    case .inboxChannel(let channelID):
      _ = try? await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", ["scope": "channel", "channelId": channelID])
    case .messages(let channels, let projects):
      var body: [String: Any] = [:]
      if !channels.isEmpty { body["channelIds"] = channels }
      if !projects.isEmpty { body["projectIds"] = projects }
      _ = try? await api.page("/api/v1/messaging/channels/unread/read", "POST", body)
    }
    await reload()
  }

  func toggleInbox(_ id: String) {
    if expandedInbox.contains(id) {
      expandedInbox.remove(id)
    } else {
      expandedInbox.insert(id)
      if id.hasPrefix("inbox:mail:") {
        let key = String(id.dropFirst("inbox:mail:".count))
        Task { await loadMailFolders(accountKey: key) }
      }
    }
  }

  private func loadMailFolders(accountKey: String) async {
    let parts = accountKey.split(separator: ":", maxSplits: 1).map(String.init)
    guard parts.count == 2, let api, api.isActive else { return }
    let encodedSource = parts[0].addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? parts[0]
    let encodedID = parts[1].addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? parts[1]
    guard let result = try? await api.get("/api/v1/comms/mail/accounts/" + encodedSource + "/" + encodedID + "/folders") else {
      return
    }
    guard api.isActive, !Task.isCancelled, data != nil else { return }
    data?.mailFolders[accountKey] = result["folders"].items
    if let current = data { api.cachedHome = current }
    compose()
  }

  private func refreshExpandedMailFolders() async {
    for rowID in expandedInbox where rowID.hasPrefix("inbox:mail:") {
      await loadMailFolders(accountKey: String(rowID.dropFirst("inbox:mail:".count)))
    }
  }

  func refreshMail() async {
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
    await reload()
    await refreshExpandedMailFolders()
  }

  func reorderMail(source: String, target: String) {
    guard source.hasPrefix("inbox:mail:"), target.hasPrefix("inbox:mail:"), let current = data else { return }
    let sourceKey = String(source.dropFirst("inbox:mail:".count))
    let targetKey = String(target.dropFirst("inbox:mail:".count))
    var keys = current.mailAccounts.map { $0["source"].text + ":" + $0.id }
    if !mailOrder.isEmpty {
      let existing = Set(keys)
      let ordered = mailOrder.filter { existing.contains($0) }
      let appended = keys.filter { !ordered.contains($0) }
      keys = ordered + appended
    }
    guard let fromIndex = keys.firstIndex(of: sourceKey), let toIndex = keys.firstIndex(of: targetKey),
          fromIndex != toIndex else { return }
    let moved = keys.remove(at: fromIndex)
    keys.insert(moved, at: toIndex)
    mailOrder = keys
    if !scope.isEmpty {
      UserDefaults.standard.set(keys, forKey: "nessie.channels.mailOrder." + scope)
    }
    data?.mailOrder = keys
    if let updated = data { api?.cachedHome = updated }
    UISelectionFeedbackGenerator().selectionChanged()
    compose()
  }

  /// Star or unstar as the conversation's own bar does: a favourite, with an older preference
  /// entry for the same item cleared on unstar.
  func setStar(type: String, id: String, room: String?, on: Bool) async {
    guard let api, api.isActive, let data else { return }
    let starred = data.me["user"]["preferences"]["starred"].items
    let same: (ChatValue) -> Bool = { ($0["type"].text == type && $0.id == id) || (room != nil && $0.id == room) }
    if !on, starred.contains(where: same) {
      let kept = starred.filter { !same($0) }.map { ["type": $0["type"].text, "id": $0.id] }
      _ = try? await api.get("/api/auth/me/preferences", "PATCH", ["starred": kept])
    }
    _ = try? await api.page("/api/v1/messaging/favorites/" + type + "/" + id, on ? "PUT" : "DELETE")
    await reload()
  }

  func stop() {
    if let mailMutationObserver {
      NotificationCenter.default.removeObserver(mailMutationObserver)
      self.mailMutationObserver = nil
    }
    credentialObserver?.cancel()
    credentialObserver = nil
    events?.cancel()
    events = nil
    readiness?.cancel()
    readiness = nil
    peoplePresence?.cancel()
    peoplePresence = nil
    availabilityExpiry?.cancel()
    availabilityExpiry = nil
    availabilityRequest = UUID()
    candidateIDs = []
    pending?.cancel()
    pendingDestination = nil
    pendingWebPath = nil
    for page in pages.values { page.retire() }
    pages = [:]
    // Nothing from the last sign-in or team stays on screen.
    data = nil
    cachedBar = nil
    menu = nil
    problem = nil
    column.snapshot = nil
    lastEventID = ""
  }

  func reload() async {
    guard let api, api.isActive else { return }
    do {
      var fresh = try await ChannelsHomeData.read(api)
      guard api.isActive, !Task.isCancelled else { return }
      // What is known about the agents' computers and mail state outlives a re-read of the menu.
      let candidates = Set(fresh.availabilityCandidates.map(\.id))
      fresh.availability = data?.availability.filter { candidates.contains($0.key) } ?? [:]
      fresh.mailFolders = data?.mailFolders ?? [:]
      fresh.mailOrder = mailOrder
      api.cachedHome = fresh
      data = fresh
      cachedBar = nil
      problem = nil
      compose()
      if let currentMenu = menu {
        ChannelsHomeCache.shared.save(CachedChannelsHome.from(
          data: fresh, menu: currentMenu,
          scope: CachedHomeScope(
            endpoint: api.endpoint.absoluteString, userID: api.userID,
            organizationID: api.organizationID, teamID: api.teamID
          )
        ))
      }
      // An agent that has just appeared is asked about at once, not at the next round.
      if candidates != candidateIDs {
        availabilityRequest = UUID()
        candidateIDs = candidates
        if readiness != nil { Task { [weak self] in await self?.readReadiness() } }
      }
      // A conversation opened from this list starts from what the list already read.
      ChatSeeds.shared.remember(ChatDirectory(home: fresh), generation: api.generation)
      ChatSeeds.shared.remember(favorites: fresh.favorites, generation: api.generation)
    } catch is CancellationError {
    } catch {
      guard api.isActive, !Task.isCancelled else { return }
      problem = error.localizedDescription
    }
  }

  var focused = false {
    didSet { if oldValue != focused { compose() } }
  }
  var selectedPath: String? {
    didSet { if oldValue != selectedPath { compose() } }
  }
  var defaultDetailPath: String? { data?.defaultDetailPath }

  private func compose() {
    guard let data else { return }
    let now = Date()
    // A published answer stops being current at validUntil even if its next network read stalls.
    availabilityExpiry?.cancel()
    let expiry = data.availability.values.lazy.filter {
      ($0.state == "online" || $0.state == "offline") && $0.until > now
    }.map(\.until).min()
    if let expiry {
      availabilityExpiry = Task { [weak self] in
        do { try await Task.sleep(for: .seconds(min(expiry.timeIntervalSince(now), 86_400))) } catch { return }
        guard let self, self.api?.isActive == true else { return }
        self.compose()
      }
    }
    var next = data.menu(collapsed: collapsed, expandedInbox: expandedInbox, selectedPath: selectedPath, now: now)
    if focused {
      // Focus mode mutes attention cues, as the web menu does.
      next.column = MenuColumn(id: next.column.id, label: next.column.label, entries: next.column.entries.map {
        MenuEntry(id: $0.id, kind: $0.kind, depth: $0.depth, title: $0.title, hint: $0.hint, count: $0.count,
          countLabel: $0.countLabel, unread: nil, unreadLabel: nil, badge: $0.badge, badgeLabel: $0.badgeLabel,
          icon: $0.icon, avatar: $0.avatar, glyph: $0.glyph, expanded: $0.expanded, selected: $0.selected,
          ancestor: $0.ancestor, emphasized: $0.emphasized, starred: $0.starred, presence: $0.presence,
          accessories: $0.accessories, commands: $0.commands, context: $0.context, reorder: $0.reorder,
          reorderGroup: $0.reorderGroup)
      })
    }
    menu = next
    column.snapshot = MenuColumnSnapshot(revision: (column.snapshot?.revision ?? 0) + 1, model: next.column)
  }

  /// Coalesce bursts of events into one read.
  func scheduleReload(after delay: Duration = .milliseconds(400)) {
    pending?.cancel()
    pending = Task { [weak self] in
      try? await Task.sleep(for: delay)
      guard !Task.isCancelled else { return }
      await self?.reload()
    }
  }

  private static let refreshing: Set<String> = [
    "message.new", "message.reply", "message.deleted", "thread.read", "directory.updated", "agent.updated",
    "agent.spawned", "alert.created", "alert.read", "channel.updated", "channel.created",
    "mail.account.updated", "mail.send.settled",
  ]

  private func listen() {
    guard events == nil else { return }
    events = Task { [weak self] in
      while !Task.isCancelled {
        guard let self, let api = self.api, api.isActive else { return }
        do {
          // The delay resets only once events flow, so a stream that closes at once backs off.
          try await api.channelEvents(after: lastEventID, connected: {}, receive: { [weak self] name, id, value in
            guard let self else { return }
            self.retryDelay = .seconds(1)
            if !id.isEmpty { self.lastEventID = id }
            let event = name.isEmpty ? value["type"].text : name
            if Self.refreshing.contains(event) { self.scheduleReload() }
          })
        } catch is CancellationError {
          return
        } catch {
          // The shared session renews the access token after an authorization failure.
        }
        try? await Task.sleep(for: retryDelay)
        retryDelay = min(retryDelay * 2, .seconds(30))
      }
    }
  }

  func toggle(_ id: String) {
    if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
  }

  private func saveCollapsed() {
    guard !scope.isEmpty else { return }
    UserDefaults.standard.set(Array(collapsed), forKey: "nessie.channels.collapsed." + scope)
  }

  private func saveExpandedInbox() {
    guard !scope.isEmpty else { return }
    UserDefaults.standard.set(Array(expandedInbox), forKey: "nessie.channels.expandedInbox." + scope)
  }

  // History: the eight channels opened most recently on this device, newest first.
  func visited(_ path: String) {
    let parts = ChatPath.parts(path)
    guard parts.count >= 2, parts[0] == "channels", let data else { return }
    let room = data.channels.first { $0.id == parts[1] }
    guard let room, room["type"].text != "dm" else { return }
    recents = Array(([RecentChannel(id: room.id, title: room["label"].text)] + recents.filter { $0.id != room.id })
      .prefix(8))
    UserDefaults.standard.set(recents.map { [$0.id, $0.title] }, forKey: "nessie.channels.recent." + scope)
  }

  private func readRecents() -> [RecentChannel] {
    (UserDefaults.standard.array(forKey: "nessie.channels.recent." + scope) as? [[String]] ?? []).compactMap {
      $0.count == 2 ? RecentChannel(id: $0[0], title: $0[1]) : nil
    }
  }

  /// The conversation with a person, when the list already holds its room.
  func knownDirectMessage(with user: String) -> String? {
    data?.channels.first {
      $0["type"].text == "dm" && $0["dmUserId"].text == user && $0["systemChannelType"].text.isEmpty
        && !$0["isGroupDm"].yes
    }.map { "/channels/" + $0.id }
  }

  var knownAssistantRoom: String? {
    let room = data?.assistant["channel"].id ?? ""
    return room.isEmpty ? nil : "/channels/" + room
  }

  /// Open a person's conversation, creating the DM the first time.
  func directMessage(with user: String) async -> String? {
    guard let api, api.isActive else { return nil }
    guard let path = try? await api.directMessagePath(for: user) else { return nil }
    scheduleReload(after: .zero)
    return path
  }

  func assistantRoom() async -> String? {
    guard let api, api.isActive else { return nil }
    let state = try? await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])
    let room = state?["channel"]["id"].text ?? ""
    scheduleReload(after: .zero)
    return room.isEmpty ? nil : "/channels/" + room
  }

  func knownAgentRoom(for agentID: String) -> String? {
    data?.channels.first {
      $0["type"].text == "dm" && !$0["isGroupDm"].yes
        && (data?.agents.first(where: { $0.id == agentID })?.servesChannel($0.id) == true)
    }.map { "/channels/" + $0.id }
  }

  func agentRoom(for agentID: String) async -> String? {
    guard let api, api.isActive else { return nil }
    guard let path = try? await api.agentConversationPath(for: agentID) else { return nil }
    scheduleReload(after: .zero)
    return path
  }

  /// Resolves an agent DM entry to its latest conversation when "Start with the latest conversation" is active.
  func preferredEntry(for path: String) -> String? {
    let parts = ChatPath.parts(path)
    guard parts.count == 2, parts[0] == "channels", let data,
      let room = data.channels.first(where: { $0.id == parts[1] }),
      room["type"].text == "dm", room["startWithLatestConversation"].yes
    else { return path }
    let assistantID = data.assistant["channel"].id == room.id ? data.assistant["agent"].id : ""
    let agentID = assistantID.isEmpty ? (data.agents.first { $0.servesChannel(room.id) }?.id ?? "") : assistantID
    return agentID.isEmpty ? path : nil
  }

  func latestEntry(for path: String) async -> String {
    let parts = ChatPath.parts(path)
    guard parts.count == 2, parts[0] == "channels", let api, let data else { return path }
    let roomID = parts[1]
    let assistantID = data.assistant["channel"].id == roomID ? data.assistant["agent"].id : ""
    let agentID = assistantID.isEmpty ? (data.agents.first { $0.servesChannel(roomID) }?.id ?? "") : assistantID
    guard !agentID.isEmpty,
      let page = try? await api.page("/api/v1/agents/" + agentID + "/conversation-summaries?channelId=" + roomID + "&limit=15"),
      let latest = page["data"].items.first(where: { $0["ticket"] == .null && $0["document"] == .null })
    else { return path }
    return "/channels/" + roomID + "/threads/" + latest.id
  }
}

struct RecentChannel: Hashable {
  let id: String
  let title: String
}

/// What the Channels home asks of the navigation stack that hosts it. The stack owns
/// every screen above the home, so the home only says which conversation to open.
final class ChannelsHomeNavigation: ObservableObject {
  /// False while a conversation or a page covers the home.
  @Published var isTop = true
  var open: (String) -> Void = { _ in }
  /// What a sheet opened from the home asks for, in a conversation's own vocabulary.
  var conversation: (String, String) -> Void = { _, _ in }
}

/// The Channels tab's root: the team bar and the menu. The phone's navigation stack
/// hosts it and pushes every conversation opened from it.
struct ChannelsHomeView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var store: ChannelsHomeStore
  @ObservedObject var navigation: ChannelsHomeNavigation
  @State private var account = false
  @State private var pendingAccountAction: (String, String)?
  @Environment(\.displayScale) private var displayScale
  @State private var width: CGFloat = 0
  @State private var trailingWidth: CGFloat = 0
  @State private var offline = false
  var inSplitColumn = false
  let action: (String, String) -> Void

  private var bar: ChannelsHomeData.Bar { store.data?.bar ?? store.cachedBar ?? ChannelsHomeData.Bar() }

  private var teamName: String {
    if !bar.teamName.isEmpty { return bar.teamName }
    guard let api = store.api else { return "" }
    return api.teams.first(where: { $0["id"].text == api.teamID })?["label"].text ?? ""
  }
  private var teamPhoto: String {
    if palette.values["teamContextId"] == store.cachedScope.teamID, let photo = palette.values["teamPhoto"], !photo.isEmpty {
      return photo
    }
    return bar.teamPhoto
  }
  private var userPhoto: String {
    if palette.values["photoUserId"] == store.cachedScope.userID, let photo = palette.values["userPhoto"], !photo.isEmpty {
      return photo
    }
    return bar.userPhoto
  }
  private var creationAvailable: Bool { store.api?.isActive == true && store.menu != nil && navigation.isTop && !account }

  var body: some View {
    home
      .environment(\.chatAPI, store.api)
      .background(NativeChatStatusInkObserver())
      .navigationTitle("")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { if (store.api?.isActive == true || store.menu != nil) && !inSplitColumn { homeBar } }
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
      .tint(palette.railInk)
      .accessibilityIdentifier("nessie.channels.home")
      .sheet(isPresented: $account, onDismiss: {
        action("status-ink", "")
        if let pending = pendingAccountAction {
          pendingAccountAction = nil
          navigation.conversation(pending.0, pending.1)
        }
      }) {
        if let api = store.api {
          ChatAccountMenu(api: api, action: { id, value in
              // The menu asks for other accounts when it opens; only leaving it closes it.
              if id == "accounts" || id == "switch-account" {
                navigation.conversation(id, value)
              } else {
                pendingAccountAction = (id, value)
                account = false
              }
            }, close: { account = false })
            .background(NativeChatStatusInkObserver())
        }
      }
      .onChange(of: palette.focused, initial: true) { _, enabled in store.focused = enabled }
      .onChange(of: store.api?.owner) { _, owner in
        guard owner != nil else { return }
        if let queued = store.pendingDestination {
          store.pendingDestination = nil
          open(queued)
        } else if let webPath = store.pendingWebPath {
          store.pendingWebPath = nil
          action("present-web", webPath)
        }
      }
      .onChange(of: creationAvailable, initial: true) { _, available in
        action("creation-available", available ? "true" : "false")
      }
      .task {
        let monitor = NWPathMonitor()
        let (updates, continuation) = AsyncStream<Bool>.makeStream(bufferingPolicy: .bufferingNewest(1))
        monitor.pathUpdateHandler = { continuation.yield($0.status == .unsatisfied) }
        monitor.start(queue: DispatchQueue(label: "works.nessie.channels.connectivity"))
        defer {
          monitor.cancel()
          continuation.finish()
        }
        for await disconnected in updates {
          let reconnected = offline && !disconnected
          offline = disconnected
          if reconnected { store.scheduleReload(after: .zero) }
        }
      }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
        store.scheduleReload(after: .zero)
        Task { await store.readLive() }
      }
      .onReceive(NotificationCenter.default.publisher(for: Notification.Name("NessieChannelsShouldReload"))) { _ in
        store.scheduleReload(after: .zero)
      }
  }

  @ViewBuilder private var home: some View {
    if offline && store.menu == nil {
      ContentUnavailableView(L("Offline"), systemImage: "wifi.slash")
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
    } else {
      sessionContent
    }
  }

  @ViewBuilder private var sessionContent: some View {
      if let menu = store.menu {
        let creationClearance = CGFloat(Double(palette.values["creationClearance"] ?? "") ?? 0)
        MenuColumnView(state: store.column, additionalBottomClearance: creationClearance,
          context: menu.context) { _, id, value in press(id, value: value, in: menu) }
          .environment(\.menuDisclosureInline, true)
          .tint(palette.accent)
          .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
          .refreshable {
            await store.reload()
            await store.readLive()
          }
      } else if let problem = store.problem {
        ContentUnavailableView {
          Label(L("Channels could not load"), systemImage: "wifi.exclamationmark")
        } description: { Text(problem) } actions: {
          Button(L("Try again")) { Task { await store.reload() } }.buttonStyle(.borderedProminent)
        }.frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
      }
  }

  // Empty history leaves one direct Alerts button. History and Alerts otherwise share the menu.
  @ToolbarContentBuilder private var homeBar: some ToolbarContent {
    if #available(iOS 26.0, *) {
      ToolbarItem(placement: .topBarLeading) { teamSwitcher }.sharedBackgroundVisibility(.hidden)
      ToolbarItem(placement: .topBarTrailing) { trailingControls }.sharedBackgroundVisibility(.hidden)
    } else {
      ToolbarItem(placement: .topBarLeading) { teamSwitcher }
      ToolbarItem(placement: .topBarTrailing) { trailingControls }
    }
  }

  private var trailingControls: some View {
    HStack(spacing: 8) {
      HStack(spacing: 0) {
        if store.recents.isEmpty {
          Button { navigation.open("/alerts") } label: { attentionGlyph("bell") }
            .accessibilityLabel(L("Alerts")).accessibilityValue(alertCount > 0 ? String(alertCount) : "")
        } else {
          Menu {
            Menu {
              ForEach(store.recents, id: \.id) { recent in
                Button(recent.title, systemImage: "number") { navigation.open("/channels/" + recent.id) }
              }
            } label: { Label(L("Recent channels"), systemImage: "clock.arrow.circlepath") }
            Button { navigation.open("/alerts") } label: {
              Label {
                Text(L("Alerts"))
              } icon: {
                if alertCount > 0 { Image(uiImage: menuAlertBadge).renderingMode(.original) }
                else { Image(systemName: "bell") }
              }
            }.accessibilityValue(alertCount > 0 ? String(alertCount) : "")
          } label: { attentionGlyph("ellipsis") }
          .accessibilityLabel(L("More actions")).accessibilityValue(alertCount > 0 ? L("Alerts") + ", " + String(alertCount) : "")
        }
        Button { action("focus", "") } label: {
          barGlyph(palette.focused ? "moon.fill" : "moon")
        }
        .accessibilityLabel(L("Focus mode"))
        .accessibilityValue(L(palette.focused ? "On" : "Off"))
      }
      .padding(.horizontal, 4)
      accountButton
    }
    .buttonStyle(.plain)
    .fixedSize()
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { trailingWidth = $0 }
  }

  private func barGlyph(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(palette.railInk)
      .frame(width: 40, height: 44).contentShape(Rectangle())
  }

  private var alertCount: Int { store.data?.attention["unreadCount"].count ?? 0 }

  private var alertBadge: some View {
    Text(verbatim: alertCount > 99 ? "99+" : String(alertCount))
      .font(.caption2.bold()).monospacedDigit()
      .foregroundStyle(ChatPalette.readableInk(on: palette.danger))
      .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
      .background(palette.danger, in: Capsule())
  }

  // A system menu row displays a title and an image. Draw the same badge as its image.
  private var menuAlertBadge: UIImage {
    let renderer = ImageRenderer(content: alertBadge)
    renderer.scale = displayScale
    return renderer.uiImage ?? UIImage()
  }

  private func attentionGlyph(_ symbol: String) -> some View {
    barGlyph(symbol).overlay(alignment: .topTrailing) {
      if alertCount > 0 { alertBadge.accessibilityHidden(true) }
    }
  }

  private var teamSwitcher: some View {
    let barWidth = width - 56
    let maximumWidth = max(44, min(barWidth / 2, barWidth - trailingWidth))
    return ChannelsToolbarTeamButton(
      name: teamName, photo: teamPhoto, maximumWidth: maximumWidth
    ) { action("team-picker", "") }
  }

  /// The account picture fills its whole round control.
  private var accountButton: some View {
    Button {
      if store.api != nil { account = true }
      else { action("wake-web", "") }
    } label: {
      ChatAvatar(name: bar.userName, photo: userPhoto, size: 44, background: palette.accent,
        foreground: palette.onAccent, border: palette.rail, presence: bar.presence, round: true)
        // A toolbar otherwise applies vibrancy separately to the fill and initials.
        .drawingGroup()
    }
    .buttonStyle(.plain)
    .accessibilityLabel(bar.userName)
    .accessibilityIdentifier("nessie.channels.account")
  }

  private func press(_ id: String, value: String, in menu: ChannelsHomeMenu) {
    if !value.isEmpty, id.hasPrefix("inbox:mail:"), value.hasPrefix("inbox:mail:") {
      store.reorderMail(source: id, target: value)
      return
    }
    switch menu.actions[id] {
    case .open(let destination): open(destination)
    case .toggle(let target): store.toggle(target)
    case .toggleInbox(let target): store.toggleInbox(target)
    case .create(let kind):
      if kind == "mail-compose" {
        navigation.open("/channels/inbox/mail/compose")
      } else if kind == "mail-connect" {
        action("present-web", "/settings/accounts")
      } else {
        action("create", kind)
      }
    case .refreshMail: Task { await store.refreshMail() }
    case .reorderMail(let source, let target): store.reorderMail(source: source, target: target)
    case .markRead(let scope): Task { await store.markRead(scope) }
    case .star(let type, let id, let room, let on): Task { await store.setStar(type: type, id: id, room: room, on: on) }
    case .web(let path):
      if store.api != nil { action("present-web", path) }
      else {
        store.pendingWebPath = path
        action("wake-web", "")
      }
    case nil: break
    }
  }

  /// A room the home already lists opens at once; only a first conversation or latest-redirect waits.
  private func open(_ destination: ChannelsHomeData.Destination) {
    guard store.api != nil else {
      store.pendingDestination = destination
      action("wake-web", "")
      return
    }
    switch destination {
    case .path(let target):
      if let immediate = store.preferredEntry(for: target) {
        navigation.open(immediate)
      } else {
        Task { navigation.open(await store.latestEntry(for: target)) }
      }
    case .person(let user):
      if let known = store.knownDirectMessage(with: user) { navigation.open(known) }
      else { Task { if let target = await store.directMessage(with: user) { navigation.open(target) } } }
    case .agent(let agentID):
      if let known = store.knownAgentRoom(for: agentID) {
        if let immediate = store.preferredEntry(for: known) { navigation.open(immediate) }
        else { Task { navigation.open(await store.latestEntry(for: known)) } }
      } else {
        Task { if let target = await store.agentRoom(for: agentID) { navigation.open(target) } }
      }
    case .assistant:
      if let known = store.knownAssistantRoom {
        if let immediate = store.preferredEntry(for: known) { navigation.open(immediate) }
        else { Task { navigation.open(await store.latestEntry(for: known)) } }
      } else {
        Task { if let target = await store.assistantRoom() { navigation.open(target) } }
      }
    }
  }
}

struct ChannelsTeamButton: View {
  let name: String
  let photo: String
  let availableWidth: CGFloat
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      ChannelsTeamLabel(name: name, photo: photo)
        .frame(width: availableWidth, alignment: .leading)
        .frame(minWidth: 44, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(L("Switch team")).accessibilityValue(name)
    .accessibilityIdentifier("nessie.channels.team")
  }
}

/// Fit the SwiftUI glyphs at the current Dynamic Type size.
struct ChannelsTeamLabel: View {
  @EnvironmentObject private var palette: ChatPalette
  let name: String
  let photo: String

  var body: some View {
    ViewThatFits(in: .horizontal) {
      if !name.isEmpty { content(label: name, chevron: true) }
      if name.count > 5 { content(label: String(name.prefix(5)) + "…", chevron: true) }
      content(label: nil, chevron: true)
      content(label: nil, chevron: false)
    }
  }

  private func content(label: String?, chevron: Bool) -> some View {
    HStack(spacing: 5) {
      ChatAvatar(name: name, photo: photo, teamMark: true, size: 30,
        background: palette.railInk.opacity(0.10), foreground: palette.railInk)
      if let label { Text(verbatim: label).font(.headline).lineLimit(1) }
      if chevron { Image(systemName: "chevron.down").font(.caption.weight(.bold)) }
    }
    .fixedSize()
    .foregroundStyle(palette.railInk)
  }
}

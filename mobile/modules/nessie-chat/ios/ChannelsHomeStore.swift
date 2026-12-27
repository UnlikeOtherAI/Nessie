import Combine
import Network
import NessieUI
import SwiftUI

/// The Channels tab's data, live: one read of everything the menu shows, refreshed
/// over the home's own event stream and whenever the app comes back.
@MainActor
final class ChannelsHomeStore: ObservableObject {
  @Published var data: ChannelsHomeData?
  @Published private(set) var menu: ChannelsHomeMenu?
  @Published private(set) var problem: String?
  /// Why something the list was asked to change was refused, said once and then gone.
  @Published var toast: NessieToast?
  @Published private(set) var recents: [RecentChannel] = []
  @Published private(set) var api: ChatAPI?
  @Published private(set) var cachedBar: ChannelsHomeData.Bar?
  @Published var collapsed: Set<String> = [] { didSet { saveCollapsed(); compose() } }
  @Published var expandedInbox: Set<String> = [] { didSet { saveExpandedInbox(); compose() } }
  var tree = ChannelsTreeState()
  /// What the menu column draws; each composition is a new revision.
  let column = MenuColumnState()
  private(set) var cachedScope: (endpoint: String, userID: String, organizationID: String, teamID: String)
  var pendingDestination: ChannelsHomeData.Destination?
  private var pages: [String: ChatAPI] = [:]
  private var events: Task<Void, Never>?
  private var readiness: Task<Void, Never>?
  private var peoplePresence: Task<Void, Never>?
  private var availabilityExpiry: Task<Void, Never>?
  private var mailSummaryTask: Task<Void, Never>?
  private var credentialObserver: AnyCancellable?
  private var mailMutationObserver: NSObjectProtocol?
  private var availabilityRequest = UUID()
  private var candidateIDs: Set<String> = []
  private var mailOrder: [String] = []
  private var lastEventID = ""
  private var hasConnectedStream = false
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
    recents = RecentChannel.saved(scope: scope)
    observeCredentials(of: api)
    restoreTree()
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
    recents = RecentChannel.saved(scope: scope)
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
    restoreTree()
  }

  var scope: String {
    [cachedScope.userID, cachedScope.organizationID, cachedScope.teamID].joined(separator: ":")
  }

  func page(_ path: String) -> ChatAPI? {
    guard let api, api.isActive else { return nil }
    let key = ChatPath.retainedKey(path)
    if let page = pages[key], page.isActive {
      page.updatePath(path)
      return page
    }
    let page = api.childPage(path)
    pages[key] = page
    return page
  }

  func released(keeping paths: [String]) {
    let retained = Set(paths.map(ChatPath.retainedKey))
    for (key, page) in pages where !retained.contains(key) {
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
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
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
      if id == ChannelsHomeData.archivedSectionID { Task { await loadArchivedChannels() } }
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
    let keys = expandedInbox.filter { $0.hasPrefix("inbox:mail:") }
      .map { String($0.dropFirst("inbox:mail:".count)) }
    guard !keys.isEmpty else { return }
    await withTaskGroup(of: Void.self) { group in
      for key in keys {
        group.addTask { [weak self] in await self?.loadMailFolders(accountKey: key) }
      }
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

  func pauseForBackground() {
    events?.cancel(); events = nil
    readiness?.cancel(); readiness = nil
    peoplePresence?.cancel(); peoplePresence = nil
    availabilityExpiry?.cancel(); availabilityExpiry = nil
    mailSummaryTask?.cancel(); mailSummaryTask = nil
    pending?.cancel(); pending = nil
    for page in pages.values { page.retire() }
    pages.removeAll(keepingCapacity: false)
  }

  func resumeFromBackground() {
    guard let api, api.isActive else { return }
    listen()
    watchReadiness()
  }

  func stop() {
    if let mailMutationObserver {
      NotificationCenter.default.removeObserver(mailMutationObserver)
      self.mailMutationObserver = nil
    }
    credentialObserver?.cancel(); credentialObserver = nil
    pauseForBackground()
    availabilityRequest = UUID()
    candidateIDs = []
    pendingDestination = nil
    // Nothing from the last sign-in or team stays on screen.
    data = nil; tree.branches = [:]; cachedBar = nil; menu = nil; problem = nil; column.snapshot = nil
    lastEventID = ""
    hasConnectedStream = false
  }

  func reload() async {
    guard let api, api.isActive else { return }
    do {
      var fresh = try await ChannelsHomeData.read(api)
      guard api.isActive, !Task.isCancelled else { return }
      // What is known about the agents' computers and mail state outlives a re-read of the menu.
      let candidates = Set(fresh.availabilityCandidates.map(\.id))
      fresh.availability = data?.availability.filter { candidates.contains($0.key) } ?? [:]
      fresh.mailSummary = data?.mailSummary ?? .null
      fresh.mailFolders = data?.mailFolders ?? [:]
      fresh.archivedChannels = data?.archivedChannels
      fresh.archivedChannelsFailed = data?.archivedChannelsFailed ?? false
      fresh.mailOrder = mailOrder
      api.cachedHome = fresh
      data = fresh
      cachedBar = nil
      problem = nil
      compose()
      Task { [weak self] in await self?.refreshTree() }
      if expandedInbox.contains(ChannelsHomeData.archivedSectionID) {
        Task { [weak self] in await self?.loadArchivedChannels() }
      }
      saveForLaunch(fresh, api)
      startMailSummaryRefresh()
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
      let status = (error as? ChatFailure)?.status ?? 0
      if status == 403 || status == 404 || status == 410 {
        data = nil
        menu = nil
      }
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

  func compose() {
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
    var next = data.menu(collapsed: collapsed, expandedInbox: expandedInbox, selectedPath: selectedPath, now: now,
      tree: tree)
    syncTree(next.branches)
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

  /// Mail unread summary can hit external IMAP/OAuth providers; fetch asynchronously so the menu renders at once.
  private func startMailSummaryRefresh() {
    guard let api, api.isActive, let current = data, !current.mailAccounts.isEmpty else { return }
    mailSummaryTask?.cancel()
    mailSummaryTask = Task { [weak self, api] in
      guard let summary = await ChannelsHomeData.readMailSummary(api),
            let self, self.api === api, api.isActive, !Task.isCancelled, var current = self.data else { return }
      guard current.mailSummary != summary else { return }
      current.mailSummary = summary
      self.data = current
      api.cachedHome = current
      self.compose()
      self.saveForLaunch(current, api)
    }
  }

  /// Coalesce bursts of events into one forced network read (retaining delta validators).
  func scheduleReload(after delay: Duration = .milliseconds(400)) {
    api?.noteMutation()
    pending?.cancel()
    pending = Task { [weak self] in
      try? await Task.sleep(for: delay)
      guard !Task.isCancelled else { return }
      await self?.reload()
    }
  }

  private static let refreshing: Set<String> = [
    "message.new", "message.updated", "message.reply", "message.reply.meta", "message.deleted",
    "message.disclosure.changed", "thread.read", "conversation.updated", "directory.updated",
    "agent.updated", "agent.spawned", "alert.created", "alert.read",
    "mail.changed", "mail.account.updated", "mail.send.settled", "realtime.gap",
  ]

  private func listen() {
    guard events == nil else { return }
    events = Task { [weak self] in
      while !Task.isCancelled {
        guard let self, let api = self.api, api.isActive else { return }
        do {
          // The delay resets only once events flow, so a stream that closes at once backs off.
          try await api.channelEvents(
            after: lastEventID,
            connected: { [weak self] in
              guard let self else { return }
              // Re-read on reconnect after a drop; skip the initial connect that immediately follows start()'s reload.
              if self.hasConnectedStream { self.scheduleReload(after: .milliseconds(100)) }
              else { self.hasConnectedStream = true }
            },
            receive: { [weak self] name, id, value in
              guard let self else { return }
              self.retryDelay = .seconds(1)
              if !id.isEmpty { self.lastEventID = id }
              let event = name.isEmpty ? value["type"].text : name
              if Self.refreshing.contains(event) { self.scheduleReload() }
            }
          )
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
    RecentChannel.save(recents, scope: scope)
  }
}

import UIKit

/// The reads and writes behind the tree. A list is asked for when its row is opened and forgotten,
/// with what was pressed to reveal, when it closes.
extension ChannelsHomeStore {
  /// Keep the menu for the next launch, without conversation titles.
  func saveForLaunch(_ fresh: ChannelsHomeData, _ api: ChatAPI) {
    guard menu != nil else { return }
    let kept = fresh.menu(collapsed: collapsed, expandedInbox: expandedInbox, selectedPath: selectedPath)
    ChannelsHomeCache.shared.save(CachedChannelsHome.from(
      data: fresh, menu: kept,
      scope: CachedHomeScope(
        endpoint: api.endpoint.absoluteString, userID: api.userID,
        organizationID: api.organizationID, teamID: api.teamID
      )
    ))
  }

  private var treeKey: String { "nessie.channels.agentsExpanded." + scope }

  func restoreTree() {
    tree.opened = UserDefaults.standard.dictionary(forKey: treeKey) as? [String: Bool] ?? [:]
  }

  /// Follow what the menu just drew: forget closed lists, read newly opened ones.
  func syncTree(_ hosts: [ChannelsTreeHost]) {
    let open = Dictionary(hosts.map { ($0.agentID, $0) }, uniquingKeysWith: { first, _ in first })
    tree.branches = tree.branches.filter { open[$0.key] == $0.value.host }
    for (agent, host) in open where tree.branches[agent] == nil {
      tree.branches[agent] = ChannelsTreeBranch(host: host)
      Task { [weak self] in await self?.readBranch(agent) }
    }
  }

  func refreshTree() async {
    // A list still on its first read is left to it.
    for (agent, branch) in tree.branches where !branch.pending { await readBranch(agent) }
  }

  /// Carry out a press in the tree; answers the address to open, if it leads anywhere.
  func perform(_ command: ChannelsTreeCommand) async -> String? {
    switch command {
    case .toggle(let agent, let open):
      tree.opened[agent] = open
      UserDefaults.standard.set(tree.opened, forKey: treeKey)
      compose()
    case .start(let agent):
      return await startConversation(agent)
    case .loadMore(let agent):
      await loadMore(agent)
    case .showMore(let agent):
      await showMore(agent)
    case .retry(let agent):
      await readBranch(agent)
    case .markRead(let channel, let thread):
      guard let api, api.isActive else { return nil }
      UISelectionFeedbackGenerator().selectionChanged()
      _ = try? await api.page("/api/v1/messaging/channels/unread/read", "POST",
        ["channelIds": [channel], "threadId": thread])
      scheduleReload(after: .zero)
    }
    return nil
  }

  /// Ten more than are shown now; a page is asked for when they reach past what is loaded.
  private func loadMore(_ agent: String) async {
    guard let branch = tree.branches[agent], !branch.chats.loading else { return }
    let loaded = branch.chatRows.count
    let target = min(branch.chatLimit, loaded) + 10
    tree.branches[agent]?.revealed = target
    compose()
    if target > loaded && branch.chats.cursor != nil { await readMore(agent, ongoing: false) }
  }

  /// Every loaded Ongoing row, and the next page once those are all shown.
  private func showMore(_ agent: String) async {
    guard let branch = tree.branches[agent], !branch.ongoing.loading else { return }
    let shown = branch.shownOngoing(active: nil).count
    let next = branch.ongoingExpanded || branch.ongoingRows.count <= shown
    tree.branches[agent]?.ongoingExpanded = true
    compose()
    if next && branch.ongoing.cursor != nil { await readMore(agent, ongoing: true) }
  }

  private func startConversation(_ agent: String) async -> String? {
    guard let branch = tree.branches[agent], !branch.starting, let api, api.isActive else { return nil }
    let home = "/channels/" + branch.host.channelID
    // With nothing said yet, the agent's home and its suggestions are the way in.
    if branch.nothingYet { return selectedPath == home ? nil : home }
    tree.branches[agent]?.starting = true
    tree.branches[agent]?.startFailed = false
    compose()
    defer {
      tree.branches[agent]?.starting = false
      compose()
    }
    do {
      let result = try await api.get("/api/v1/agents/" + agent + "/conversations", "POST",
        ["channelId": branch.host.channelID])
      let id = result["conversation"].id
      let room = result["conversation"]["channel"].id
      guard api.isActive, UUID(uuidString: id) != nil, UUID(uuidString: room) != nil else {
        throw ChatFailure(message: channelsTreeText("agentTree.startFailed"))
      }
      ChatComposerArrival.expect(id)
      scheduleReload()
      return "/channels/" + room + "/threads/" + id
    } catch {
      tree.branches[agent]?.startFailed = true
      return nil
    }
  }

  private typealias Summaries = (rows: [ChatValue], next: String?)

  private func summaries(_ host: ChannelsTreeHost, ongoing: Bool, cursor: String?) async throws -> Summaries {
    guard let api, api.isActive else { throw CancellationError() }
    var target = URLComponents()
    target.path = "/api/v1/agents/" + host.agentID + "/conversation-summaries"
    target.queryItems = [
      URLQueryItem(name: "channelId", value: host.channelID), URLQueryItem(name: "limit", value: "15"),
      URLQueryItem(name: "bound", value: ongoing ? "only" : "exclude")
    ] + (cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? [])
    // The server parses '+' in a form query as a space.
    let path = target.string?.replacingOccurrences(of: "+", with: "%2B") ?? ""
    let page = try await api.page(path)
    guard case .array(let rows) = page["data"] else { throw URLError(.cannotParseResponse) }
    let next = page["meta"]["nextCursor"].text
    return (rows, page["meta"]["hasMore"].yes && !next.isEmpty ? next : nil)
  }

  /// Read a half again as deep as it has been paged.
  private func reread(_ half: ChannelsTreeHalf, _ host: ChannelsTreeHost, ongoing: Bool) async -> ChannelsTreeHalf {
    guard !half.loading else { return half }
    var next = ChannelsTreeHalf()
    do {
      var cursor: String?
      repeat {
        let (rows, following) = try await summaries(host, ongoing: ongoing, cursor: cursor)
        let seen = Set(next.rows.map(\.id))
        next.rows += rows.filter { !seen.contains($0.id) }
        next.depth += 1
        cursor = following
      } while cursor != nil && next.depth < half.depth
      next.cursor = cursor
      next.retryMore = half.retryMore && cursor != nil && cursor == half.cursor
      next.failed = next.retryMore
      return next
    } catch {
      return half.afterFailure(error, appending: false)
    }
  }

  private func readBranch(_ agent: String) async {
    guard let branch = tree.branches[agent] else { return }
    async let chats = reread(branch.chats, branch.host, ongoing: false)
    async let ongoing = reread(branch.ongoing, branch.host, ongoing: true)
    let answers = await (chats, ongoing)
    guard tree.branches[agent]?.host == branch.host else { return }
    // An older-page read may already have replaced or revoked this half.
    if tree.branches[agent]?.chats == branch.chats { tree.branches[agent]?.chats = answers.0 }
    if tree.branches[agent]?.ongoing == branch.ongoing { tree.branches[agent]?.ongoing = answers.1 }
    await readStanding(agent)
    compose()
    if answers.0.retryRefresh || answers.1.retryRefresh { retryBranch(agent) }
  }

  /// A failed list stays open and is asked for again without a press.
  private func retryBranch(_ agent: String) {
    Task { [weak self] in
      try? await Task.sleep(for: .seconds(30))
      guard let self, let branch = self.tree.branches[agent], branch.chats.retryRefresh || branch.ongoing.retryRefresh
      else { return }
      await self.readBranch(agent)
    }
  }

  private func readMore(_ agent: String, ongoing: Bool) async {
    let path: WritableKeyPath<ChannelsTreeBranch, ChannelsTreeHalf> = ongoing ? \.ongoing : \.chats
    guard let branch = tree.branches[agent], let cursor = branch[keyPath: path].cursor else { return }
    tree.branches[agent]?[keyPath: path].loading = true
    tree.branches[agent]?[keyPath: path].failed = false
    tree.branches[agent]?[keyPath: path].retryMore = false
    compose()
    do {
      let (rows, next) = try await summaries(branch.host, ongoing: ongoing, cursor: cursor)
      guard tree.branches[agent]?.host == branch.host, var half = tree.branches[agent]?[keyPath: path],
        half.loading, half.cursor == cursor else { return }
      let seen = Set(half.rows.map(\.id))
      half.rows += rows.filter { !seen.contains($0.id) }
      half.cursor = next
      half.depth += 1
      half.loading = false
      half.failed = false
      tree.branches[agent]?[keyPath: path] = half
    } catch {
      guard tree.branches[agent]?.host == branch.host, let half = tree.branches[agent]?[keyPath: path],
        half.loading, half.cursor == cursor else { return }
      tree.branches[agent]?[keyPath: path] = half.afterFailure(error, appending: true)
    }
    compose()
  }

  /// The conversation on screen is listed even before anything has been said in it, and one in
  /// Ongoing even when its page has not been read yet.
  private func readStanding(_ agent: String) async {
    let parts = ChatPath.parts(selectedPath ?? "")
    guard let branch = tree.branches[agent], let api, api.isActive else { return }
    guard parts.count == 4, parts[0] == "channels", parts[1] == branch.host.channelID, parts[2] == "threads",
      !(branch.chats.rows + branch.ongoing.rows).contains(where: { $0.id == parts[3] })
    else {
      tree.branches[agent]?.standing = nil
      return
    }
    guard !branch.chats.pending, !branch.ongoing.pending,
      let record = try? await api.get("/api/v1/agents/threads/" + parts[3] + "/conversation")
    else { return }
    let bound = !record["source"]["kind"].text.isEmpty
    let listable = record.id == parts[3] && record["isGeneral"] != .flag(true) && record["agentId"].text == agent
      && record["ticket"] == .null && record["document"] == .null
      && (record["lastActivityAt"] == .null || bound) && record["channel"].id == branch.host.channelID
    tree.branches[agent]?.standing = listable ? record : nil
  }
}

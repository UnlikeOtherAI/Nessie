import Foundation

/// Tree navigation: an agent's conversations under its row in the Channels menu, by the rules of
/// the web's `SidebarConversationsBranch`.
struct ChannelsTreeHost: Hashable {
  let agentID: String
  let channelID: String
  let name: String
}

/// Ongoing and the chats each page on their own.
struct ChannelsTreeHalf: Equatable {
  var rows: [ChatValue] = []
  var cursor: String?
  var depth = 0
  var loading = false
  var failed = false
  var retryMore = false
  var pending: Bool { depth == 0 && !failed }
  /// Failed before it ever answered, so what it holds is unknown.
  var unknown: Bool { depth == 0 && failed }

  func afterFailure(_ error: Error, appending: Bool) -> ChannelsTreeHalf {
    if let status = (error as? ChatFailure)?.status, [401, 403, 404].contains(status) {
      return ChannelsTreeHalf(failed: true)
    }
    var retained = self
    retained.failed = true
    retained.loading = false
    retained.retryMore = appending || retryMore
    return retained
  }

  var retryRefresh: Bool { failed && !retryMore }
}

struct ChannelsTreeBranch {
  var host: ChannelsTreeHost
  var chats = ChannelsTreeHalf()
  var ongoing = ChannelsTreeHalf()
  /// "The last two days" is measured from when the list was opened.
  var openedAt = Date()
  var revealed: Int?
  var ongoingExpanded = false
  /// The conversation on screen while the server's pages leave it out.
  var standing: ChatValue?
  var starting = false
  var startFailed = false

  private var standingOngoing: Bool { standing.map { !$0["source"]["kind"].text.isEmpty } == true }
  var chatRows: [ChatValue] {
    chats.unknown ? [] : (standing.map { standingOngoing ? [] : [$0] } ?? []) + chats.rows
  }
  var ongoingRows: [ChatValue] {
    ongoing.unknown ? [] : (standingOngoing ? standing.map { [$0] } ?? [] : []) + ongoing.rows
  }

  /// Those active within two days, never fewer than three rows nor more than fifteen.
  var chatLimit: Int {
    if let revealed { return revealed }
    let cutoff = openedAt.addingTimeInterval(-2 * 24 * 60 * 60)
    let recent = chatRows.prefix { row in
      let active = chatDate(row["lastActivityAt"].text) ?? chatDate(row["createdAt"].text)
      return active.map { $0 >= cutoff } == true
    }.count
    return min(15, max(3, recent))
  }
  var shownChats: [ChatValue] { Array(chatRows.prefix(chatLimit)) }
  var moreChats: Bool { chatRows.count > chatLimit || chats.cursor != nil }

  /// The first five, and further when the conversation on screen is further down.
  func shownOngoing(active: String?) -> [ChatValue] {
    guard !ongoingExpanded else { return ongoingRows }
    let index = ongoingRows.firstIndex { $0.id == active } ?? -1
    return Array(ongoingRows.prefix(max(5, index + 1)))
  }

  var pending: Bool { chats.pending && ongoing.pending }
  var failed: Bool { chats.unknown && ongoing.unknown }
  /// Both halves answered and neither holds or will bring a row.
  var nothingYet: Bool {
    [chats, ongoing].allSatisfy { !$0.pending && !$0.unknown && $0.cursor == nil }
      && chatRows.isEmpty && ongoingRows.isEmpty
  }
}

struct ChannelsTreeState {
  /// Which agents' lists the reader opened or closed, by agent.
  var opened: [String: Bool] = [:]
  var branches: [String: ChannelsTreeBranch] = [:]
}

enum ChannelsTreeCommand {
  case toggle(agent: String, open: Bool)
  case start(agent: String)
  case loadMore(agent: String)
  case showMore(agent: String)
  case retry(agent: String)
  case markRead(channel: String, thread: String)
}

func channelsTreeText(_ key: String, name: String = "") -> String {
  localizedText(key, table: "ChannelsTree").replacingOccurrences(of: "{{name}}", with: name)
}

enum ChannelsHomeTree {
  /// The mark of what reports into an Ongoing row, as a menu symbol.
  private static let sourceIcons = [
    "schedule": "calendarClock", "event": "zap", "project": "checklist", "workflow": "automations",
    "crm_watches": "eye", "newsletter_subscribers": "newsletter", "manual": "play"
  ]

  /// Put each open agent's conversations under its row, and a chevron on every such row.
  static func grow(
    _ menu: inout ChannelsHomeMenu, hosts: [String: ChannelsTreeHost], state: ChannelsTreeState,
    selectedPath: String?
  ) {
    guard !hosts.isEmpty else { return }
    let parts = ChatPath.parts(selectedPath ?? "")
    let room = parts.count >= 2 && parts[0] == "channels" ? parts[1] : nil
    let thread = parts.count == 4 && parts[0] == "channels" && parts[2] == "threads" ? parts[3] : nil
    var entries: [MenuEntry] = []
    for entry in menu.column.entries {
      guard let host = hosts[entry.id] else {
        entries.append(entry)
        continue
      }
      let open = state.opened[host.agentID] ?? (room == host.channelID)
      let toggle = entry.id + "#tree"
      let label = channelsTreeText(open ? "agentTree.collapse" : "agentTree.expand", name: host.name)
      menu.actions[toggle] = .tree(.toggle(agent: host.agentID, open: !open))
      entries.append(disclosing(entry, open: open, command: command(toggle, label, role: "disclosure")))
      guard open else { continue }
      menu.branches.append(host)
      var builder = Builder(menu: menu, host: host, prefix: entry.id + "#tree:", depth: entry.depth + 1)
      let held = state.branches[host.agentID].flatMap { $0.host == host ? $0 : nil }
      builder.fill(held ?? ChannelsTreeBranch(host: host), thread: host.channelID == room ? thread : nil)
      menu = builder.menu
      entries += builder.entries
    }
    menu.column = MenuColumn(id: menu.column.id, label: menu.column.label, entries: entries)
  }

  private static func command(_ id: String, _ label: String, role: String, disabled: Bool = false) -> MenuCommand {
    MenuCommand(id: id, label: label, role: role, icon: nil, danger: nil, disabled: disabled, items: nil)
  }

  private static func disclosing(_ entry: MenuEntry, open: Bool, command: MenuCommand) -> MenuEntry {
    MenuEntry(id: entry.id, kind: entry.kind, depth: entry.depth, title: entry.title, hint: entry.hint,
      count: entry.count, countLabel: entry.countLabel, unread: entry.unread, unreadLabel: entry.unreadLabel,
      badge: entry.badge, badgeLabel: entry.badgeLabel, icon: entry.icon, avatar: entry.avatar, glyph: entry.glyph,
      expanded: open, selected: entry.selected, ancestor: entry.ancestor, emphasized: entry.emphasized,
      starred: entry.starred, presence: entry.presence, accessories: entry.accessories,
      commands: entry.commands + [command], context: entry.context, reorder: entry.reorder,
      reorderGroup: entry.reorderGroup)
  }

  private struct Builder {
    var menu: ChannelsHomeMenu
    let host: ChannelsTreeHost
    let prefix: String
    let depth: Int
    var entries: [MenuEntry] = []

    private mutating func add(
      _ key: String, kind: String = "row", title: String, hint: String? = nil, icon: String? = nil,
      unread: Int = 0, selected: Bool = false, action: HomeAction? = nil, actionLabel: String? = nil,
      disabled: Bool = false
    ) {
      let id = prefix + key
      var commands: [MenuCommand] = []
      if let action {
        menu.actions[id + "#do"] = action
        commands = [command(id + "#do", actionLabel ?? title, role: kind == "row" ? "select" : "action",
          disabled: disabled)]
      }
      entries.append(MenuEntry(id: id, kind: kind, depth: depth, title: title, hint: hint, count: nil,
        countLabel: nil, unread: unread > 0 ? String(unread) : nil,
        unreadLabel: unread > 0 ? String(format: L("%lld unread"), Int64(unread)) : nil, badge: nil,
        badgeLabel: nil, icon: icon, avatar: nil, glyph: nil, expanded: nil, selected: selected ? true : nil,
        ancestor: nil, emphasized: nil, starred: nil, presence: nil, accessories: nil, commands: commands,
        context: nil, reorder: nil, reorderGroup: nil))
    }

    private mutating func conversation(_ record: ChatValue, ongoing: Bool, thread: String?) {
      let room = record["channel"].id
      let kind = record["source"]["kind"].text
      let unread = record["unreadCount"].count
      let key = "conversation:" + record.id
      // Ongoing rows often share a title; when each last spoke tells them apart.
      add(key, title: ConversationRules.title(record),
        hint: ongoing ? ChatTranscript.relative(record["lastActivityAt"].text) : nil,
        icon: ongoing ? ChannelsHomeTree.sourceIcons[kind] : nil, unread: unread, selected: record.id == thread,
        action: .open(.path("/channels/" + room + "/threads/" + record.id)))
      guard unread > 0 else { return }
      let read = prefix + key + "#read"
      menu.actions[read] = .tree(.markRead(channel: host.channelID, thread: record.id))
      menu.context[prefix + key] = [
        MenuContextItem(id: read, label: L("Mark all as read"), symbol: "checkmark.circle")
      ]
    }

    /// A half still loading, or failed, says so where its rows would be.
    private mutating func status(
      _ key: String, _ half: ChannelsTreeHalf, nothingYet: Bool, more: ChannelsTreeCommand
    ) {
      if half.failed && !nothingYet {
        add(key + ":failed", kind: "error", title: channelsTreeText("agentTree.loadFailed"),
          action: .tree(half.retryMore ? more : .retry(agent: host.agentID)), actionLabel: L("Try again"))
      }
      if half.pending { add(key + ":loading", kind: "note", title: L("Loading…")) }
    }

    mutating func fill(_ branch: ChannelsTreeBranch, thread: String?) {
      add("new", title: L(branch.starting ? "Starting…" : "New conversation"), icon: "plus",
        action: .tree(.start(agent: host.agentID)),
        actionLabel: channelsTreeText("agentTree.newWith", name: host.name), disabled: branch.starting)
      if branch.startFailed {
        add("start-failed", kind: "error", title: channelsTreeText("agentTree.startFailed"))
      }
      if branch.pending {
        add("loading", kind: "note", title: L("Loading…"))
        return
      }
      if branch.failed {
        add("load-failed", kind: "error", title: channelsTreeText("agentTree.loadFailed"),
          action: .tree(.retry(agent: host.agentID)), actionLabel: L("Try again"))
        return
      }
      let nothingYet = branch.nothingYet
      if nothingYet { add("empty", kind: "note", title: L("No conversations yet")) }
      status("ongoing", branch.ongoing, nothingYet: nothingYet, more: .showMore(agent: host.agentID))
      let ongoing = branch.shownOngoing(active: thread)
      if !ongoing.isEmpty || branch.ongoing.cursor != nil {
        add("ongoing", kind: "heading", title: L("Ongoing"))
        for record in ongoing { conversation(record, ongoing: true, thread: thread) }
        if !branch.ongoing.retryMore
          && (branch.ongoing.cursor != nil || (!branch.ongoingExpanded && branch.ongoingRows.count > ongoing.count)) {
          let loading = branch.ongoing.loading
          add("ongoing-more", title: L(loading ? "Loading…" : "Show more"),
            action: .tree(.showMore(agent: host.agentID)), disabled: loading)
        }
        if !branch.shownChats.isEmpty || branch.chats.pending { add("chats", kind: "heading", title: L("Chats")) }
      }
      status("chats", branch.chats, nothingYet: nothingYet, more: .loadMore(agent: host.agentID))
      for record in branch.shownChats { conversation(record, ongoing: false, thread: thread) }
      if branch.moreChats && !branch.chats.retryMore {
        let loading = branch.chats.loading
        add("more", title: L(loading ? "Loading…" : "Load more"), action: .tree(.loadMore(agent: host.agentID)),
          actionLabel: loading ? nil : channelsTreeText("agentTree.loadMoreWith", name: host.name),
          disabled: loading)
      }
    }
  }
}

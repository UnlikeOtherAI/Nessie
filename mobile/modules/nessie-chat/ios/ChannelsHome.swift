import Foundation

/// What the Channels home shows, read from the API with the native session and
/// composed by the same rules as the web Channels menu
/// (docs/plans/2026-11-26-native-channels-home.md, "Data sources").
struct ChannelsHomeData {
  struct Bar: Equatable {
    var teamName = ""
    var teamPhoto = ""
    var userName = ""
    var userPhoto = ""
    var presence = "offline"
  }

  /// A row the home can open, with what the chat page needs to show it.
  enum Destination: Hashable {
    case path(String)
    case person(userID: String)
    case assistant
  }

  var me: ChatValue = .null
  var channels: [ChatValue] = []
  var projects: [ChatValue] = []
  var users: [ChatValue] = []
  var agents: [ChatValue] = []
  var favorites: [ChatValue] = []
  var assistant: ChatValue = .null
  var locked: [ChatValue] = []
  var attention: ChatValue = .null
  var threadsUnread = 0
  var presence: [String: ChatValue] = [:]
  /// Whether the computer a local agent runs on answers now, by agent. Read beside the menu,
  /// one agent at a time, as the web's `AgentAvailability` does: an ordinary agent has no entry.
  var availability: [String: Availability] = [:]

  struct Availability: Equatable {
    let state: String
    let until: Date
  }

  /// An agent that runs on a person's computer rather than with a hosted provider.
  static func runsLocally(_ agent: ChatValue) -> Bool {
    let provider = agent["provider"].text
    return provider == "local/ollama" || provider == "executor/chatgpt"
      || !agent["localInferenceBindingId"].text.isEmpty
  }

  /// The agents whose rows may carry a readiness dot: the local ones, and the built-in ones a
  /// person may have pointed at their own computer.
  var availabilityCandidates: [ChatValue] {
    var seen = Set<String>()
    return (agents + [assistant["agent"]]).filter {
      !$0.id.isEmpty && (Self.runsLocally($0) || $0["systemManaged"].yes) && seen.insert($0.id).inserted
    }
  }

  static func readAvailability(of agent: ChatValue, _ api: ChatAPI) async -> Availability? {
    guard let value = try? await api.get("/api/agents/" + agent.id + "/availability") else { return nil }
    // A built-in agent has a dot only once it runs on somebody's computer.
    guard runsLocally(agent) || !value["inference"]["provider"].text.isEmpty else { return nil }
    guard let until = chatDate(value["validUntil"].text) else {
      return Availability(state: "unknown", until: .distantFuture)
    }
    return Availability(state: value["availability"].text, until: until)
  }

  static func read(_ api: ChatAPI) async throws -> Self {
    async let me = api.get("/api/auth/me")
    async let channels = api.get("/api/channels")
    async let projects = api.get("/api/projects")
    async let users = api.get("/api/users")
    async let agents = api.get("/api/agents?scope=all")
    // Parts the menu can draw without: a failed read leaves its badge or row out.
    async let favorites = try? api.get("/api/favorites")
    async let assistant = try? api.get("/api/personal-assistant")
    async let locked = try? api.get("/api/channels/locked")
    async let attention = try? api.get("/api/alerts/summary")
    async let activity = try? api.get("/api/threads/activity?unread=true")
    async let presence = try? api.get("/api/presence")
    var data = Self()
    data.me = try await me
    data.channels = try await channels.items
    data.projects = try await projects.items
    data.users = try await users.items
    data.agents = try await agents.items
    data.favorites = await favorites?.items ?? []
    data.assistant = await assistant ?? .null
    data.locked = await locked?.items ?? []
    data.attention = await attention ?? .null
    data.threadsUnread = await activity?["unreadTotal"].count ?? 0
    for entry in await presence?["users"].items ?? [] { data.presence[entry["userId"].text] = entry }
    return data
  }

  var viewerID: String { me["user"]["id"].text }

  var bar: Bar {
    let team = activeTeam
    let viewer = users.first { $0.id == viewerID }
    return Bar(
      teamName: team["label"].text.nilIfEmpty ?? team["name"].text.nilIfEmpty ?? team["teamName"].text,
      teamPhoto: team["avatarImageUrl"].text,
      userName: me["user"]["displayName"].text,
      userPhoto: viewer?["avatarUrl"].text.nilIfEmpty ?? me["user"]["avatarUrl"].text,
      presence: presence[viewerID]?["state"].text.nilIfEmpty ?? "active")
  }

  /// The team this session is on: UOA's directory entry, else the membership row (`admin/src/lib/teams.ts`).
  private var activeTeam: ChatValue {
    let teamID = me["context"]["teamId"].text
    let directory = me["uoaTeams"].items
    if let entry = directory.first(where: { $0["active"].yes }) ?? directory.first(where: {
      $0["teamId"].text == teamID || $0["id"].text == teamID })
    { return entry }
    for organization in me["memberships"].items {
      for project in organization["projects"].items {
        if let team = project["teams"].items.first(where: { $0["teamId"].text == teamID }) { return team }
      }
    }
    return .null
  }

  /// Every team the picker offers, each with its organisation: UOA's directory, else the memberships.
  var teams: [ChatValue] {
    let directory = me["uoaTeams"].items
    if !directory.isEmpty { return directory }
    return me["memberships"].items.flatMap { organization in
      organization["projects"].items.flatMap { project in
        project["teams"].items.map { team in
          ChatValue.object(["teamId": team["teamId"], "name": team["teamName"],
            "organizationId": organization["organizationId"], "organizationName": organization["organizationName"]])
        }
      }
    }
  }
}

private extension String {
  var nilIfEmpty: String? { isEmpty ? nil : self }
}

/// Starred keeps star order; a project gathers its starred rooms where it first appears.
private enum StarredPart {
  case rows([MenuEntry])
  case project(String)
}

private func kind(_ channel: ChatValue) -> String { channel["systemChannelType"].text }
private func isAssistantRoom(_ channel: ChatValue) -> Bool { kind(channel) == "personal_assistant" }
private func isUserDM(_ channel: ChatValue) -> Bool {
  channel["type"].text == "dm" && !["personal_assistant", "external_agent", "system_agent"].contains(kind(channel))
    && !channel["dmUserId"].text.isEmpty
}
private func isProjectOwned(_ channel: ChatValue) -> Bool {
  kind(channel) != "client_channel" && channel["scope"].text != "clients"
    && !channel["projectId"].text.isEmpty && !channel["projectName"].text.isEmpty
}
private func unread(_ channel: ChatValue?) -> Int { channel?["unreadCount"].count ?? 0 }

/// What a row or header does when tapped. Starring lives on the conversation's own bar.
enum HomeAction {
  case open(ChannelsHomeData.Destination)
  case toggle(String)
  case create(String)
}

/// The home's rows as the menu column draws them, and what each control does.
struct ChannelsHomeMenu {
  var column: MenuColumn
  var actions: [String: HomeAction]
}

extension ChannelsHomeData {
  /// Compose the Channels menu. `collapsed` holds the sections and projects the reader closed.
  func menu(collapsed: Set<String>, now: Date = Date()) -> ChannelsHomeMenu {
    var entries: [MenuEntry] = []
    var actions: [String: HomeAction] = [:]
    let channelByID = Dictionary(channels.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

    // Starred: preferences first, then favorites, deduped by type and id.
    var starred: [(type: String, id: String)] = []
    var seen = Set<String>()
    let preferenceStars = me["user"]["preferences"]["starred"].items.map { ($0["type"].text, $0.id) }
    let favoriteStars = favorites.map { ($0["targetType"].text, $0["targetId"].text) }
    for (type, id) in preferenceStars + favoriteStars where seen.insert(type + ":" + id).inserted {
      starred.append((type, id))
    }
    let starredChannels = Set(starred.filter { $0.type == "channel" }.map(\.id))
    let starredProjects = Set(starred.filter { $0.type == "project" }.map(\.id))
    let starredAgents = Set(starred.filter { $0.type == "agent" }.map(\.id))
    let starredUsers = Set(starred.filter { $0.type == "user" }.map(\.id))

    // Projects and their rooms, oldest first (`useSidebarTree.ts`).
    let owned = channels.filter(isProjectOwned)
    let rooms = owned.filter { $0["type"].text != "dm" }
    let standalone = rooms.filter { $0["scope"].text == "standalone" }
    var projectRecords: [String: ChatValue] = Dictionary(projects.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    var roomsByProject: [String: [ChatValue]] = [:]
    for room in rooms where room["scope"].text != "standalone" {
      let project = room["projectId"].text
      roomsByProject[project, default: []].append(room)
      if projectRecords[project] == nil {
        projectRecords[project] = .object(["id": .string(project), "name": room["projectName"],
          "createdAt": room["createdAt"], "avatarEmoji": .null])
      }
    }
    let byCreation: (ChatValue, ChatValue) -> Bool = { $0["createdAt"].text < $1["createdAt"].text }
    let allProjects = projectRecords.values.sorted(by: byCreation)
    func projectRooms(_ project: ChatValue) -> [ChatValue] { (roomsByProject[project.id] ?? []).sorted(by: byCreation) }

    // People with a conversation, the viewer first (`sidebar-dm-lists.ts`).
    let viewer = users.first { $0.id == viewerID }
    let people: [ChatValue] = [viewer ?? me["user"]] + users.filter { $0.id != viewerID }
    func dm(of person: String) -> ChatValue? {
      channels.first { isUserDM($0) && $0["dmUserId"].text == person }
    }
    func listedDM(_ channel: ChatValue) -> Bool {
      if unread(channel) > 0 { return true }
      guard let last = chatDate(channel["lastMessageAt"].text) else { return false }
      return now.timeIntervalSince(last) < 14 * 24 * 60 * 60
    }
    func starredPerson(_ id: String) -> Bool {
      starredUsers.contains(id) || dm(of: id).map { starredChannels.contains($0.id) } == true
    }

    let assistantRoom = channels.first(where: isAssistantRoom)
    let assistantAgent: ChatValue = assistant["agent"].id.isEmpty
      ? agents.first { $0["agentKind"].text == "personal_assistant" } ?? .null : assistant["agent"]

    // Row builders.
    func badge(_ count: Int) -> (String?, String?) {
      count > 0 ? (String(count), String(format: L("%lld unread"), Int64(count))) : (nil, nil)
    }
    func row(_ id: String, title: String, depth: Int, icon: String? = nil, avatar: String? = nil,
      glyph: String? = nil, unread count: Int = 0, emphasized: Bool = false, hint: String? = nil,
      accessories: [MenuAccessory]? = nil, presence: String? = nil, to destination: Destination?,
      disclosure: Bool? = nil) -> MenuEntry
    {
      // A row is one tap target: it opens, or a group row opens and closes.
      var commands: [MenuCommand] = []
      if let destination {
        commands.append(MenuCommand(id: id + "#open", label: title, role: "select", disabled: false))
        actions[id + "#open"] = .open(destination)
      }
      if let disclosure {
        let label = String(format: L(disclosure ? "Collapse %@" : "Expand %@"), title)
        commands.append(MenuCommand(id: id + "#toggle", label: label, role: "disclosure", disabled: false))
        actions[id + "#toggle"] = .toggle(id)
      }
      let (text, label) = badge(count)
      return MenuEntry(id: id, kind: "row", depth: depth, title: title, hint: hint, count: nil, countLabel: nil,
        unread: text, unreadLabel: label, badge: nil, badgeLabel: nil, icon: icon, avatar: avatar, glyph: glyph,
        expanded: disclosure, selected: nil, ancestor: nil, emphasized: emphasized ? true : nil,
        starred: nil, presence: presence, accessories: accessories, commands: commands, reorder: nil,
        reorderGroup: nil)
    }
    func note(_ id: String, _ text: String, depth: Int) -> MenuEntry {
      MenuEntry(id: id, kind: "note", depth: depth, title: text, hint: nil, count: nil, countLabel: nil, unread: nil,
        unreadLabel: nil, badge: nil, badgeLabel: nil, icon: nil, avatar: nil, glyph: nil, expanded: nil,
        selected: nil, ancestor: nil, emphasized: nil, starred: nil, presence: nil, accessories: nil, commands: [],
        reorder: nil, reorderGroup: nil)
    }
    func roomRow(_ room: ChatValue, prefix: String = "", depth: Int) -> MenuEntry {
      let locked = room["visibility"].text == "protected" || room["visibility"].text == "private"
      let title = room["label"].text
      return row(prefix + "channel:" + room.id, title: title, depth: depth,
        icon: locked ? "lock" : "channel", unread: unread(room), to: .path("/channels/" + room.id))
    }
    func lockedRows(_ project: String?, listed: [ChatValue], depth: Int) -> [MenuEntry] {
      let ids = Set(listed.map(\.id))
      return locked.filter { ($0["projectId"].text.nilIfEmpty) == project && !ids.contains($0.id) }.map {
        row("channel:" + $0.id, title: $0["label"].text, depth: depth, icon: "lock",
          to: .path("/channels/" + $0.id))
      }
    }
    func projectBadge(_ project: ChatValue, _ shown: [ChatValue]) -> Int {
      shown.map(unread).reduce(0, +) + attention["assignedWork"]["projects"][project.id].count
        + attention["knowledge"]["projects"][project.id].count
    }
    func projectRows(_ project: ChatValue, _ shown: [ChatValue], prefix: String = "") -> [MenuEntry] {
      let id = prefix + "project:" + project.id
      // A starred project lists its rooms open; elsewhere a project opens and closes.
      let inStarred = !prefix.isEmpty
      let open = inStarred || !collapsed.contains(id)
      let emoji = project["avatarEmoji"].text
      let title = project["name"].text
      var rows = [row(id, title: title, depth: 1, icon: emoji.isEmpty ? "folder" : nil, glyph: emoji.nilIfEmpty,
        unread: inStarred ? shown.map(unread).reduce(0, +) : open ? 0 : projectBadge(project, shown),
        emphasized: true, to: nil, disclosure: inStarred ? nil : open)]
      if open {
        let children = shown.map { roomRow($0, prefix: prefix, depth: 2) }
          + (prefix.isEmpty ? lockedRows(project.id, listed: shown, depth: 2) : [])
        rows += children.isEmpty ? [note(id + ":empty", L("There are no channels yet."), depth: 2)] : children
      }
      return rows
    }
    func personRow(_ person: ChatValue, prefix: String = "") -> MenuEntry {
      let room = dm(of: person.id)
      let status = presence[person.id]
      let emoji = status?["statusEmoji"].text ?? ""
      let title = person["displayName"].text
      return row(prefix + "user:" + person.id, title: title, depth: 1,
        avatar: person["avatarUrl"].text.nilIfEmpty, glyph: "", unread: unread(room),
        hint: person.id == viewerID ? L("you") : nil,
        accessories: emoji.isEmpty ? nil : [MenuAccessory(label: status?["statusLabel"].text.nilIfEmpty ?? emoji,
          text: emoji, icon: nil, warning: nil, progress: nil)],
        presence: status?["state"].text.nilIfEmpty ?? "offline",
        to: room.map { Destination.path("/channels/" + $0.id) } ?? Destination.person(userID: person.id))
    }
    func agentName(_ agent: ChatValue) -> String { agent["displayName"].text.nilIfEmpty ?? agent["name"].text }
    /// An agent's picture when it has one, else the bolt the web draws.
    func agentPicture(_ agent: ChatValue) -> (icon: String?, avatar: String?, glyph: String?) {
      let photo = agent["avatarUrl"].text
      return photo.hasPrefix("https://") ? (nil, photo, "") : ("bot", nil, nil)
    }
    /// The dot on an agent that runs on a computer: whether that computer answers now. Red when
    /// it does not, as on the web; an agent with a hosted model has none.
    func agentPresence(_ agent: ChatValue) -> String? {
      guard let known = availability[agent.id] else { return Self.runsLocally(agent) ? "unknown" : nil }
      guard known.until > now else { return "unknown" }
      return known.state == "online" ? "online" : known.state == "offline" ? "unavailable" : "unknown"
    }
    func agentRow(_ room: ChatValue, prefix: String = "") -> MenuEntry? {
      if let agent = agents.first(where: { $0["channelIds"].items.contains(.string(room.id)) }) {
        let title = agentName(agent)
        let picture = agentPicture(agent)
        return row(prefix + "agent:" + agent.id, title: title, depth: 1, icon: picture.icon, avatar: picture.avatar,
          glyph: picture.glyph, unread: unread(room), presence: agentPresence(agent),
          to: .path("/channels/" + room.id))
      }
      guard kind(room) == "external_agent" || kind(room) == "system_agent" else { return nil }
      return row(prefix + "agent:" + room.id, title: room["label"].text, depth: 1, icon: "bot", unread: unread(room),
        to: .path("/channels/" + room.id))
    }
    func groupRow(_ room: ChatValue, prefix: String = "") -> MenuEntry {
      return row(prefix + "group:" + room.id, title: room["label"].text, depth: 1, icon: "users",
        unread: unread(room), to: .path("/channels/" + room.id))
    }
    func assistantRow(prefix: String = "") -> MenuEntry {
      let picture = agentPicture(assistantAgent)
      let title = L("Personal Assistant")
      return row(prefix + "assistant", title: title, depth: 1, icon: picture.icon, avatar: picture.avatar,
        glyph: picture.glyph, unread: unread(assistantRoom),
        presence: assistantAgent.id.isEmpty ? nil : agentPresence(assistantAgent),
        to: assistantRoom.map { Destination.path("/channels/" + $0.id) } ?? Destination.assistant)
    }
    func header(_ id: String, _ title: String, unread count: Int, icon: String?, create: (String, String)?)
      -> MenuEntry
    {
      let open = !collapsed.contains(id)
      let (text, label) = open ? (nil, nil) : badge(count)
      let toggle = String(format: L(open ? "Collapse %@" : "Expand %@"), title)
      actions[id + "#toggle"] = .toggle(id)
      var commands = [MenuCommand(id: id + "#toggle", label: toggle, role: "disclosure", disabled: false)]
      if let (kind, label) = create {
        commands.append(MenuCommand(id: id + "#create", label: label, role: "action", disabled: false))
        actions[id + "#create"] = .create(kind)
      }
      return MenuEntry(id: id, kind: "header", depth: 0, title: title, hint: nil, count: nil, countLabel: nil,
        unread: text, unreadLabel: label, badge: nil, badgeLabel: nil, icon: icon, avatar: nil, glyph: nil,
        expanded: open, selected: nil, ancestor: nil, emphasized: nil, starred: nil, presence: nil,
        accessories: nil, commands: commands, reorder: nil, reorderGroup: nil)
    }
    func section(_ id: String, _ title: String, unread count: Int, icon: String? = nil,
      create: (String, String)? = nil, rows: [MenuEntry])
    {
      entries.append(header(id, title, unread: count, icon: icon, create: create))
      if !collapsed.contains(id) { entries += rows }
    }
    func total(_ rows: [MenuEntry]) -> Int { rows.compactMap { $0.unread.flatMap(Int.init) }.reduce(0, +) }

    // Threads and Unread messages.
    let allUnread = channels.map(unread).reduce(0, +)
    entries.append(row("threads", title: L("Threads"), depth: 0, unread: threadsUnread, emphasized: threadsUnread > 0,
      to: .path("/threads")))
    entries.append(row("unread-messages", title: L("Unread messages"), depth: 0, unread: allUnread,
      emphasized: allUnread > 0, to: .path("/unread-messages")))

    // Starred, in star order (`useVisibleStarredEntries.ts`).
    var starredRows: [MenuEntry] = []
    var starredProjectRows: [String: (project: ChatValue, rooms: [ChatValue])] = [:]
    var starredOrder: [StarredPart] = []
    for item in starred {
      switch item.type {
      case "project":
        guard let project = projectRecords[item.id] else { continue }
        if starredProjectRows[project.id] == nil { starredOrder.append(.project(project.id)) }
        starredProjectRows[project.id] = (project, projectRooms(project))
      case "channel":
        guard let room = channelByID[item.id], isProjectOwned(room) else { continue }
        if room["scope"].text == "standalone" || room["type"].text == "dm" {
          let listed: MenuEntry?
          if isAssistantRoom(room) { listed = assistantRow(prefix: "starred:") }
          else if room["isGroupDm"].yes { listed = groupRow(room, prefix: "starred:") }
          else if isUserDM(room) {
            let person = people.first { $0.id == room["dmUserId"].text }
              ?? .object(["id": room["dmUserId"], "displayName": room["label"]])
            listed = personRow(person, prefix: "starred:")
          } else if room["type"].text == "dm" { listed = agentRow(room, prefix: "starred:") }
          else { listed = roomRow(room, prefix: "starred:", depth: 1) }
          if let listed { starredOrder.append(.rows([listed])) }
          continue
        }
        let project = room["projectId"].text
        guard !starredProjects.contains(project), let record = projectRecords[project] else { continue }
        if var existing = starredProjectRows[project] {
          if !existing.rooms.contains(where: { $0.id == room.id }) { existing.rooms.append(room) }
          starredProjectRows[project] = existing
        } else {
          starredOrder.append(.project(project))
          starredProjectRows[project] = (record, [room])
        }
      case "agent":
        guard let agent = agents.first(where: { $0.id == item.id }) ?? (assistantAgent.id == item.id ? assistantAgent : nil)
        else { continue }
        if agent.id == assistantAgent.id {
          starredOrder.append(.rows([assistantRow(prefix: "starred:")]))
        } else {
          let room = channels.first { agent["channelIds"].items.contains(.string($0.id)) && $0["type"].text == "dm" }
          let picture = agentPicture(agent)
          starredOrder.append(.rows([row("starred:agent:" + agent.id, title: agentName(agent), depth: 1,
            icon: picture.icon, avatar: picture.avatar, glyph: picture.glyph, unread: unread(room),
            presence: agentPresence(agent),
            to: room.map { Destination.path("/channels/" + $0.id) } ?? Destination.path("/agents/" + agent.id))]))
        }
      default:
        guard let person = people.first(where: { $0.id == item.id }) else { continue }
        starredOrder.append(.rows([personRow(person, prefix: "starred:")]))
      }
    }
    for part in starredOrder {
      switch part {
      case .rows(let rows): starredRows += rows
      case .project(let id):
        if let entry = starredProjectRows[id] { starredRows += projectRows(entry.project, entry.rooms, prefix: "starred:") }
      }
    }
    if !starredOrder.isEmpty {
      section("starred", L("Starred"), unread: total(starredRows.filter { $0.depth <= 1 }), icon: "star",
        rows: starredRows)
    }

    // Projects: starred projects and rooms are drawn in Starred only.
    let visibleProjects = allProjects.filter { !starredProjects.contains($0.id) }.compactMap {
      project -> (ChatValue, [ChatValue])? in
      let all = projectRooms(project)
      let shown = all.filter { !starredChannels.contains($0.id) }
      return shown.isEmpty && !all.isEmpty ? nil : (project, shown)
    }
    let projectEntries = visibleProjects.isEmpty
      ? [note("projects:empty", L("There are no projects in this team yet."), depth: 1)]
      : visibleProjects.flatMap { projectRows($0.0, $0.1) }
    section("projects", L("Projects"), unread: visibleProjects.map { projectBadge($0.0, $0.1) }.reduce(0, +),
      create: ("project", L("Create project")), rows: projectEntries)

    // Shared channels.
    let shared = standalone.filter { !starredChannels.contains($0.id) }.sorted(by: byCreation)
    let sharedRows = shared.map { roomRow($0, depth: 1) } + lockedRows(nil, listed: shared, depth: 1)
    section("channels", L("Shared channels"), unread: shared.map(unread).reduce(0, +),
      create: ("channel", L("Create channel")), rows: sharedRows.isEmpty ? [note("channels:empty", L("There are no shared channels yet."), depth: 1)] : sharedRows)

    // Direct messages: the assistant, the viewer, agents, groups, then everyone else with a conversation.
    let assistantStarred = starredAgents.contains(assistantAgent.id)
      || assistantRoom.map { starredChannels.contains($0.id) } == true
    let agentRooms = channels.filter {
      $0["type"].text == "dm" && !isAssistantRoom($0) && !$0["isGroupDm"].yes && !isUserDM($0)
        && (!$0["lastMessageAt"].text.isEmpty || starredChannels.contains($0.id))
    }
    let agentRows = agentRooms.filter { room in
      !starredChannels.contains(room.id)
        && !agents.contains { starredAgents.contains($0.id) && $0["channelIds"].items.contains(.string(room.id)) }
    }.compactMap { agentRow($0) }
    let groupRows = channels.filter { $0["isGroupDm"].yes && !starredChannels.contains($0.id) }.map { groupRow($0) }
    let others = people.dropFirst().filter { person in
      !starredPerson(person.id) && dm(of: person.id).map(listedDM) == true
    }
    var direct: [MenuEntry] = assistantStarred ? [] : [assistantRow()]
    if !starredPerson(viewerID) { direct.append(personRow(people[0])) }
    direct += agentRows + groupRows + others.map { personRow($0) }
    section("dms", L("Direct messages"), unread: total(direct), rows: direct)

    return ChannelsHomeMenu(column: MenuColumn(id: "channels", label: L("Channels"), entries: entries),
      actions: actions)
  }
}

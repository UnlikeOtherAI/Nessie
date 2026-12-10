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
    case agent(agentID: String)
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
  var mailAccounts: [ChatValue] = []
  var mailSummary: ChatValue = .null
  var inboxUnread: ChatValue = .null
  var mailFolders: [String: [ChatValue]] = [:]
  var mailOrder: [String] = []
  var presence: [String: ChatValue] = [:]
  /// The integrated products and the surfaces they declare, read beside the menu. A product that
  /// declares a chat assistant gets a row of its own under the viewer's conversation.
  var products: [ChatValue] = []
  /// Whether the computer a local agent runs on answers now, by agent. Read beside the menu,
  /// one agent at a time, as the web's `AgentAvailability` does: an ordinary agent has no entry.
  var availability: [String: Availability] = [:]

  struct Availability: Equatable {
    let state: String
    let until: Date
  }

  /// A product's own assistant, pinned in Direct messages as `useSidebarDms` pins it: the room is
  /// the product's external-agent channel, found by the product's name.
  struct ProductAssistant {
    let slug: String
    let label: String
    let glyph: String
    let room: ChatValue
  }

  /// Whether a surface's requirements hold for the live product, every clause ANDed
  /// (`collectProductSurfaces`).
  private static func meets(_ product: ChatValue, _ requires: ChatValue) -> Bool {
    if requires["linked"].yes && product["accountLink"]["status"].text != "linked" { return false }
    if requires["teamEnabled"].yes && !product["teamEnablement"]["enabled"].yes { return false }
    let capability = requires["capability"].text
    if !capability.isEmpty && !product["capabilities"].items.contains(.string(capability)) { return false }
    if requires["connectorActive"].yes && product["mcpInstallation"]["lifecycleState"].text != "active" {
      return false
    }
    return true
  }

  /// The product assistants that are live and already have their room; one whose room is not set
  /// up yet does not appear, as on the web.
  var productAssistants: [ProductAssistant] {
    products.flatMap { product -> [ProductAssistant] in
      product["surfaces"].items.compactMap { surface in
        guard surface["type"].text == "chat_assistant", Self.meets(product, surface["requires"]),
          let room = channels.first(where: {
            kind($0) == "external_agent" && $0["label"].text == product["name"].text
          })
        else { return nil }
        let label = surface["label"].text
        return ProductAssistant(slug: surface["productSlug"].text.nilIfEmpty ?? product["slug"].text,
          label: label, glyph: surface["iconGlyph"].text.nilIfEmpty ?? String(label.prefix(1)).uppercased(),
          room: room)
      }
    }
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

  /// Scoped display snapshot persisted in Caches so a returning launch paints the Channels menu
  /// immediately once live session admission confirms `(endpoint, userId, organizationId, teamId)`.
  struct Snapshot: Codable {
    var version = 1
    var savedAt: TimeInterval
    var me: ChatValue
    var channels: [ChatValue]
    var projects: [ChatValue]
    var users: [ChatValue]
    var agents: [ChatValue]
    var favorites: [ChatValue]
    var assistant: ChatValue
    var locked: [ChatValue]
    var attention: ChatValue
    var threadsUnread: Int
    var mailAccounts: [ChatValue]
    var mailSummary: ChatValue
    var inboxUnread: ChatValue
    var products: [ChatValue]
  }

  func snapshot(at now: Date = Date()) -> Snapshot {
    Snapshot(
      savedAt: now.timeIntervalSince1970, me: me, channels: channels, projects: projects,
      users: users, agents: agents, favorites: favorites, assistant: assistant, locked: locked,
      attention: attention, threadsUnread: threadsUnread, mailAccounts: mailAccounts,
      mailSummary: mailSummary, inboxUnread: inboxUnread, products: products
    )
  }

  init(snapshot: Snapshot) {
    me = snapshot.me
    channels = snapshot.channels
    projects = snapshot.projects
    users = snapshot.users
    agents = snapshot.agents
    favorites = snapshot.favorites
    assistant = snapshot.assistant
    locked = snapshot.locked
    attention = snapshot.attention
    threadsUnread = snapshot.threadsUnread
    mailAccounts = snapshot.mailAccounts
    mailSummary = snapshot.mailSummary
    inboxUnread = snapshot.inboxUnread
    products = snapshot.products
  }

  init() {}

  static func read(
    _ api: ChatAPI,
    seededMe: ChatValue? = nil,
    previous: ChannelsHomeData? = nil,
    onCore: (@MainActor (Self) -> Void)? = nil
  ) async throws -> Self {
    // Launch core menu reads and secondary enrichment reads together, but render as soon as the
    // core reads settle instead of blocking the entire Channels menu on slower secondary endpoints.
    async let meTask: ChatValue = {
      if let seededMe, !seededMe["user"]["id"].text.isEmpty { return seededMe }
      return try await api.get("/api/auth/me")
    }()
    async let channels = api.get("/api/channels")
    async let projects = api.get("/api/projects")
    async let users = api.get("/api/users")
    async let agents = api.get("/api/agents?scope=all")
    async let favorites = try? api.get("/api/favorites")
    // Parts the menu can draw without: started in parallel, merged once ready.
    async let assistant = try? api.get("/api/personal-assistant")
    async let locked = try? api.get("/api/channels/locked")
    async let attention = try? api.get("/api/alerts/summary")
    async let mailAccounts = try? api.get("/api/mail/accounts")
    async let mailSummary = try? api.get("/api/mail/accounts/summary")
    async let inboxUnread = try? api.get("/api/channels/inbox/unread")
    async let presence = try? api.get("/api/presence")
    async let products = try? api.get("/api/integrations/products")

    var data = previous ?? Self()
    data.me = try await meTask
    data.channels = try await channels.items
    data.projects = try await projects.items
    data.users = try await users.items
    data.agents = try await agents.items
    data.favorites = await favorites?.items ?? []
    if let onCore {
      await onCore(data)
    }

    data.assistant = await assistant ?? .null
    data.locked = await locked?.items ?? []
    data.attention = await attention ?? .null
    data.mailAccounts = await mailAccounts?.items ?? []
    data.mailSummary = await mailSummary ?? .null
    let inbox = await inboxUnread
    data.inboxUnread = inbox ?? .null
    if let inbox, inbox != .null {
      data.threadsUnread = inbox["threadsUnreadTotal"].count
    } else {
      // Only hit the legacy threads activity endpoint when `/api/channels/inbox/unread` is unavailable.
      let activity = try? await api.get("/api/threads/activity?unread=true")
      data.threadsUnread = activity?["unreadTotal"].count ?? 0
    }
    data.presence = Self.presenceByUser(await presence)
    data.products = await products?.items ?? []
    return data
  }

  static func presenceByUser(_ list: ChatValue?) -> [String: ChatValue] {
    var byUser: [String: ChatValue] = [:]
    for entry in list?["users"].items ?? [] { byUser[entry["userId"].text] = entry }
    return byUser
  }

  /// A person's presence, as the web's `PresenceProvider` reports it: the server's entry, offline
  /// when there is none. The viewer is online while they use the app, unless they chose Away.
  func presenceState(of person: String) -> String {
    let entry = presence[person]
    guard person == viewerID else { return entry?["state"].text.nilIfEmpty ?? "offline" }
    return entry?["manualState"].text == "away" ? "away" : "online"
  }

  var viewerID: String { me["user"]["id"].text }

  var bar: Bar {
    let team = activeTeam
    let viewer = users.first { $0.id == viewerID }
    let userPhoto = ChatAvatarSpec.person(
      id: viewerID,
      uoaSub: viewer?["uoaSub"].text.nilIfEmpty ?? me["user"]["uoaSub"].text,
      attachment: viewer?["avatarAttachmentId"].text.nilIfEmpty ?? me["user"]["avatarAttachmentId"].text,
      remote: viewer?["avatarUrl"].text.nilIfEmpty ?? me["user"]["avatarUrl"].text
    ) ?? ""
    return Bar(
      teamName: team["label"].text.nilIfEmpty ?? team["name"].text.nilIfEmpty ?? team["teamName"].text,
      teamPhoto: team["avatarImageUrl"].text,
      userName: me["user"]["displayName"].text,
      userPhoto: userPhoto,
      presence: presenceState(of: viewerID))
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

  var defaultDetailPath: String? {
    if let first = channels.first { return "/channels/" + first.id }
    let assistantRoomID = assistant["channel"].id
    return assistantRoomID.isEmpty ? nil : "/channels/" + assistantRoomID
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

/// What "mark as read" covers: the thread activity, inbox unread scopes, or the messages of some rooms or projects.
enum HomeReadScope {
  case threads
  case inboxProject(String)
  case inboxDirect
  case inboxShared
  case inboxChannel(String)
  case messages(channels: [String], projects: [String])
}

/// What a row or header does when tapped, or when its long-press menu is used.
enum HomeAction {
  case open(ChannelsHomeData.Destination)
  case toggle(String)
  case toggleInbox(String)
  case create(String)
  case refreshMail
  case reorderMail(source: String, target: String)
  case markRead(HomeReadScope)
  /// Star or unstar a person, agent, project or room; `room` is the conversation an older
  /// preference may have starred in its place.
  case star(type: String, id: String, room: String?, on: Bool)
  /// A page the app does not draw itself.
  case web(String)
}

/// The home's rows as the menu column draws them, and what each control does.
struct ChannelsHomeMenu {
  var column: MenuColumn
  var actions: [String: HomeAction]
  /// What a long press on a row offers, by row, as the web's row menu does.
  var context: [String: [MenuContextItem]] = [:]
}

extension ChannelsHomeData {
  /// Compose the Channels menu. `collapsed` holds the sections and projects the reader closed.
  /// `expandedInbox` holds mailbox/triage rows inside `INBOX` that the reader expanded.
  func menu(
    collapsed: Set<String>,
    expandedInbox: Set<String> = [],
    selectedPath: String? = nil,
    now: Date = Date()
  ) -> ChannelsHomeMenu {
    var entries: [MenuEntry] = []
    var actions: [String: HomeAction] = [:]
    var context: [String: [MenuContextItem]] = [:]
    let channelByID = Dictionary(channels.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let selectedPathname = selectedPath?.split(separator: "?", maxSplits: 1).first.map(String.init)
    let selectedParts = selectedPathname?.split(separator: "/").map(String.init) ?? []
    let selectedChannelID = (selectedParts.count >= 2 && selectedParts[0] == "channels") ? selectedParts[1] : nil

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
          "createdAt": room["createdAt"], "avatarEmoji": room["projectAvatarEmoji"],
          "avatarAttachmentId": room["projectAvatarAttachmentId"]])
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

    let productAssistants = self.productAssistants
    let productRooms = Set(productAssistants.map { $0.room.id })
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
        commands.append(MenuCommand(id: id + "#open", label: title, role: "select", icon: nil, danger: nil,
          disabled: false, items: nil))
        actions[id + "#open"] = .open(destination)
      }
      if let disclosure {
        let label = String(format: L(disclosure ? "Collapse %@" : "Expand %@"), title)
        commands.append(MenuCommand(id: id + "#toggle", label: label, role: "disclosure", icon: nil, danger: nil,
          disabled: false, items: nil))
        actions[id + "#toggle"] = .toggle(id)
      }
      let (text, label) = badge(count)
      var isSelected = false
      if let destination {
        switch destination {
        case .path(let target):
          let targetPathname = String(target.split(separator: "?", maxSplits: 1).first ?? Substring(target))
          let targetParts = targetPathname.split(separator: "/").map(String.init)
          if let targetInbox = ChatPath.inboxRoute(target), let currentPath = selectedPath,
             let currentInbox = ChatPath.inboxRoute(currentPath) {
            switch (targetInbox, currentInbox) {
            case (.mailInbox(let tAcc, let tFolder, _), .mailInbox(let cAcc, let cFolder, _)):
              isSelected = tAcc == cAcc && (tFolder ?? "INBOX").caseInsensitiveCompare(cFolder ?? "INBOX") == .orderedSame
            case (.mailInbox(let tAcc, let tFolder, _), .mailThread(let cAcc, _, let cFolder)):
              isSelected = tAcc == cAcc && (tFolder ?? "INBOX").caseInsensitiveCompare(cFolder ?? "INBOX") == .orderedSame
            default:
              isSelected = targetInbox == currentInbox
            }
          } else if targetPathname == "/threads" || targetPathname == "/unread-messages" {
            isSelected = selectedPathname == targetPathname
          } else if let selectedChannelID, targetParts == ["channels", selectedChannelID] {
            isSelected = true
          }
        case .assistant:
          isSelected = assistantRoom.map { $0.id == selectedChannelID } == true
        case .person(let userID):
          if let selectedChannelID, let selectedRoom = channelByID[selectedChannelID] {
            isSelected = isUserDM(selectedRoom) && selectedRoom["dmUserId"].text == userID
          }
        case .agent(let agentID):
          if let selectedChannelID {
            isSelected = agents.first { $0.id == agentID }?.servesChannel(selectedChannelID) == true
          }
        }
      }
      return MenuEntry(id: id, kind: "row", depth: depth, title: title, hint: hint, count: nil, countLabel: nil,
        unread: text, unreadLabel: label, badge: nil, badgeLabel: nil, icon: icon, avatar: avatar, glyph: glyph,
        expanded: disclosure, selected: isSelected ? true : nil, ancestor: nil, emphasized: emphasized ? true : nil,
        starred: nil, presence: presence, accessories: accessories, commands: commands, context: nil, reorder: nil,
        reorderGroup: nil)
    }
    func note(_ id: String, _ text: String, depth: Int) -> MenuEntry {
      MenuEntry(id: id, kind: "note", depth: depth, title: text, hint: nil, count: nil, countLabel: nil, unread: nil,
        unreadLabel: nil, badge: nil, badgeLabel: nil, icon: nil, avatar: nil, glyph: nil, expanded: nil,
        selected: nil, ancestor: nil, emphasized: nil, starred: nil, presence: nil, accessories: nil, commands: [],
        context: nil, reorder: nil, reorderGroup: nil)
    }
    /// The actions a long press offers on a row or header: mark what is waiting read, star or
    /// unstar, and a project's settings. Nothing is offered that would do nothing.
    func contextual(_ entry: MenuEntry, read: HomeReadScope? = nil,
      pending: Int? = nil, star: (type: String, id: String, room: String?)? = nil,
      settings project: String? = nil) -> MenuEntry
    {
      var items: [MenuContextItem] = []
      if let read, (pending ?? (entry.unread == nil ? 0 : 1)) > 0 {
        actions[entry.id + "#read"] = .markRead(read)
        items.append(MenuContextItem(id: entry.id + "#read", label: L("Mark all as read"), symbol: "checkmark.circle"))
      }
      if let star {
        let on = starred.contains { $0.type == star.type && $0.id == star.id }
          || star.room.map { starredChannels.contains($0) } == true
        actions[entry.id + "#star"] = .star(type: star.type, id: star.id, room: star.room, on: !on)
        items.append(MenuContextItem(id: entry.id + "#star", label: L(on ? "Remove from Starred" : "Add to Starred"),
          symbol: on ? "star.slash" : "star"))
      }
      if let project {
        actions[entry.id + "#add-channel"] = .create("channel:" + project)
        items.append(MenuContextItem(id: entry.id + "#add-channel", label: L("Add channel"), symbol: "plus"))
        actions[entry.id + "#settings"] = .web("/projects/" + project + "/settings")
        items.append(MenuContextItem(id: entry.id + "#settings", label: L("Project settings"), symbol: "gearshape"))
      }
      if !items.isEmpty { context[entry.id] = items }
      return entry
    }
    func roomRow(_ room: ChatValue, prefix: String = "", depth: Int) -> MenuEntry {
      let locked = room["visibility"].text == "protected" || room["visibility"].text == "private"
      let title = room["label"].text
      return contextual(row(prefix + "channel:" + room.id, title: title, depth: depth,
        icon: locked ? "lock" : "channel", unread: unread(room), to: .path("/channels/" + room.id)),
        read: .messages(channels: [room.id], projects: []), star: ("channel", room.id, nil))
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
      let attachment = project["avatarAttachmentId"].text
      let emoji = project["avatarEmoji"].text
      let avatar = ChatAvatarSpec.attachment(attachment)
      let icon = (avatar == nil && emoji.isEmpty) ? "folder" : nil
      let glyph = avatar != nil ? (emoji.nilIfEmpty ?? "") : emoji.nilIfEmpty
      let title = project["name"].text
      var rows = [contextual(row(id, title: title, depth: 1, icon: icon, avatar: avatar, glyph: glyph,
        unread: inStarred ? shown.map(unread).reduce(0, +) : open ? 0 : projectBadge(project, shown),
        emphasized: true, to: nil, disclosure: inStarred ? nil : open),
        read: .messages(channels: [], projects: [project.id]), star: ("project", project.id, nil), settings: project.id)]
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
      let avatar = ChatAvatarSpec.person(
        id: person.id, uoaSub: person["uoaSub"].text,
        attachment: person["avatarAttachmentId"].text, remote: person["avatarUrl"].text)
      return contextual(row(prefix + "user:" + person.id, title: title, depth: 1,
        avatar: avatar, glyph: "", unread: unread(room),
        hint: person.id == viewerID ? L("you") : nil,
        accessories: emoji.isEmpty ? nil : [MenuAccessory(label: status?["statusLabel"].text.nilIfEmpty ?? emoji,
          text: emoji, icon: nil, warning: nil, progress: nil)],
        presence: presenceState(of: person.id),
        to: room.map { Destination.path("/channels/" + $0.id) } ?? Destination.person(userID: person.id)),
        read: room.map { HomeReadScope.messages(channels: [$0.id], projects: []) }, star: ("user", person.id, room?.id))
    }
    func agentName(_ agent: ChatValue) -> String { agent["displayName"].text.nilIfEmpty ?? agent["name"].text }
    /// An agent's picture and role glyph, matching `AgentAvatar`. Only an unbootstrapped
    /// empty record falls back to `"bot"`.
    func agentPicture(_ agent: ChatValue) -> (icon: String?, avatar: String?, glyph: String?) {
      guard !agent.id.isEmpty || !agent["avatarAttachmentId"].text.isEmpty || !agent["role"].text.isEmpty else {
        return ("bot", nil, nil)
      }
      let glyph = ChatIdentityArt.agentGlyph(role: agent["role"].text, emoji: agent["avatarEmoji"].text)
      let avatar = ChatAvatarSpec.agent(agent, viewerID: viewerID)
      return (nil, avatar, glyph)
    }
    /// The dot on an agent that runs on a computer: whether that computer answers now. Red when
    /// it does not, as on the web; an agent with a hosted model has none.
    func agentPresence(_ agent: ChatValue) -> String? {
      guard let known = availability[agent.id] else { return Self.runsLocally(agent) ? "unknown" : nil }
      guard known.until > now else { return "unknown" }
      return known.state == "online" ? "online" : known.state == "offline" ? "unavailable" : "unknown"
    }
    func agentRow(_ room: ChatValue, prefix: String = "") -> MenuEntry? {
      if let agent = agents.first(where: { $0.servesChannel(room.id) }) {
        let title = agentName(agent)
        let picture = agentPicture(agent)
        return contextual(row(prefix + "agent:" + agent.id, title: title, depth: 1, icon: picture.icon,
          avatar: picture.avatar, glyph: picture.glyph, unread: unread(room), presence: agentPresence(agent),
          to: .path("/channels/" + room.id)),
          read: .messages(channels: [room.id], projects: []), star: ("agent", agent.id, room.id))
      }
      guard kind(room) == "external_agent" || kind(room) == "system_agent" else { return nil }
      let fallback = ChatAvatarSpec(background: ChatIdentityArt.fallbackAgentBackground(room.id)).encoded
      return contextual(row(prefix + "agent:" + room.id, title: room["label"].text, depth: 1,
        avatar: fallback, glyph: "⚡", unread: unread(room), to: .path("/channels/" + room.id)),
        read: .messages(channels: [room.id], projects: []), star: ("channel", room.id, nil))
    }
    /// A product's assistant keeps its glyph and no readiness dot, as on the web.
    func productAssistantRow(_ item: ProductAssistant, prefix: String = "") -> MenuEntry {
      contextual(row(prefix + "assistant:" + item.slug, title: item.label, depth: 1, glyph: item.glyph,
        unread: unread(item.room), to: .path("/channels/" + item.room.id)),
        read: .messages(channels: [item.room.id], projects: []), star: ("channel", item.room.id, nil))
    }
    func groupRow(_ room: ChatValue, prefix: String = "") -> MenuEntry {
      return contextual(row(prefix + "group:" + room.id, title: room["label"].text, depth: 1, icon: "users",
        unread: unread(room), to: .path("/channels/" + room.id)),
        read: .messages(channels: [room.id], projects: []), star: ("channel", room.id, nil))
    }
    func assistantRow(prefix: String = "") -> MenuEntry {
      let picture = agentPicture(assistantAgent)
      let title = L("Personal Assistant")
      var target: (type: String, id: String, room: String?)?
      if !assistantAgent.id.isEmpty { target = ("agent", assistantAgent.id, assistantRoom?.id) }
      return contextual(row(prefix + "assistant", title: title, depth: 1, icon: picture.icon, avatar: picture.avatar,
        glyph: picture.glyph, unread: unread(assistantRoom),
        presence: assistantAgent.id.isEmpty ? nil : agentPresence(assistantAgent),
        to: assistantRoom.map { Destination.path("/channels/" + $0.id) } ?? Destination.assistant),
        read: assistantRoom.map { HomeReadScope.messages(channels: [$0.id], projects: []) },
        star: target)
    }
    func header(_ id: String, _ title: String, unread count: Int, icon: String?, create: (String, String)?)
      -> MenuEntry
    {
      let open = !collapsed.contains(id)
      let (text, label) = open ? (nil, nil) : badge(count)
      let toggle = String(format: L(open ? "Collapse %@" : "Expand %@"), title)
      actions[id + "#toggle"] = .toggle(id)
      var commands = [MenuCommand(id: id + "#toggle", label: toggle, role: "disclosure", icon: nil, danger: nil,
        disabled: false, items: nil)]
      if let (kind, label) = create {
        commands.append(MenuCommand(id: id + "#create", label: label, role: "action", icon: nil, danger: nil,
          disabled: false, items: nil))
        actions[id + "#create"] = .create(kind)
      }
      return MenuEntry(id: id, kind: "header", depth: 0, title: title, hint: nil, count: nil, countLabel: nil,
        unread: text, unreadLabel: label, badge: nil, badgeLabel: nil, icon: icon, avatar: nil, glyph: nil,
        expanded: open, selected: nil, ancestor: nil, emphasized: nil, starred: nil, presence: nil,
        accessories: nil, commands: commands, context: nil, reorder: nil, reorderGroup: nil)
    }
    func section(_ id: String, _ title: String, unread count: Int, icon: String? = nil,
      create: (String, String)? = nil, read: HomeReadScope? = nil, rows: [MenuEntry])
    {
      entries.append(contextual(header(id, title, unread: count, icon: icon, create: create), read: read,
        pending: count))
      if !collapsed.contains(id) { entries += rows }
    }
    /// The rooms the rows open, for marking a whole section read.
    /// Nil when there are none: an empty scope would mean everything.
    func readScope(for rows: [MenuEntry]) -> HomeReadScope? {
      let channels = rows.compactMap { row -> String? in
        guard case .open(.path(let path)) = actions[row.id + "#open"], path.hasPrefix("/channels/") else { return nil }
        return String(path.dropFirst("/channels/".count))
      }
      let projects = rows.filter { $0.id.hasPrefix("starred:project:") }.map { String($0.id.dropFirst("starred:project:".count)) }
      return channels.isEmpty && projects.isEmpty ? nil : .messages(channels: channels, projects: projects)
    }
    func total(_ rows: [MenuEntry]) -> Int { rows.compactMap { $0.unread.flatMap(Int.init) }.reduce(0, +) }

    // Unified INBOX section (`top` retired: Email accounts + Threads + unread Projects/Direct/Shared).
    func mailAccountKey(_ account: ChatValue) -> String {
      account["source"].text + ":" + account.id
    }
    func encodedSegment(_ value: String) -> String {
      value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
    }
    func encodedQuery(_ value: String) -> String {
      value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+?#"))) ?? value
    }
    func folderTitle(_ folder: ChatValue) -> String {
      switch folder["role"].text {
      case "inbox": return L("Inbox")
      case "flagged": return L("Flagged")
      case "drafts": return L("Drafts")
      case "sent": return L("Sent")
      case "archive": return L("Archive")
      case "junk": return L("Junk")
      case "trash": return L("Trash")
      default: return folder["name"].text.nilIfEmpty ?? folder.id
      }
    }
    func folderIcon(_ role: String) -> String {
      switch role {
      case "inbox": return "inbox"
      case "flagged": return "bookmark"
      case "drafts": return "pencil"
      case "sent": return "rocket"
      case "archive": return "archive"
      case "junk": return "shieldAlert"
      case "trash": return "trash"
      default: return "folder"
      }
    }
    func providerGlyph(_ source: String) -> String {
      switch source {
      case "gmail": return "G"
      case "microsoft": return "M"
      default: return "@"
      }
    }

    let orderIndex = Dictionary(mailOrder.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: { a, _ in a })
    let orderedAccounts = mailAccounts.enumerated().sorted { lhs, rhs in
      let leftRank = orderIndex[mailAccountKey(lhs.element)] ?? Int.max
      let rightRank = orderIndex[mailAccountKey(rhs.element)] ?? Int.max
      if leftRank != rightRank { return leftRank < rightRank }
      return lhs.offset < rhs.offset
    }.map(\.element)

    let summaryByKey = Dictionary(
      mailSummary["accounts"].items.map { ($0["source"].text + ":" + $0["accountId"].text, $0) },
      uniquingKeysWith: { first, _ in first }
    )
    let readableAccounts = orderedAccounts.filter {
      $0["canRead"].yes || $0["status"].text == "needs_reauthorization"
    }
    let sendableAccount = orderedAccounts.first { $0["canSend"].yes && $0["status"].text == "active" }
    let totalMailUnread = orderedAccounts.reduce(0) { sum, account in
      sum + (summaryByKey[mailAccountKey(account)]?["unreadCount"].count ?? 0)
    }

    var inboxRows: [MenuEntry] = []
    if readableAccounts.count >= 2 {
      let allID = "inbox:mail:all"
      let allEntry = row(allID, title: L("All Inboxes"), depth: 1, icon: "mail",
        unread: totalMailUnread, emphasized: totalMailUnread > 0, to: .path("/channels/inbox/all"))
      actions[allID + "#refresh"] = .refreshMail
      context[allID] = [MenuContextItem(id: allID + "#refresh", label: L("Refresh mailboxes"), symbol: "arrow.clockwise")]
      inboxRows.append(allEntry)
    }

    if orderedAccounts.isEmpty {
      let connectID = "inbox:mail:connect"
      actions[connectID + "#open"] = .web("/settings/accounts")
      let connectEntry = MenuEntry(
        id: connectID, kind: "row", depth: 1, title: L("Connect email"), hint: nil, count: nil, countLabel: nil,
        unread: nil, unreadLabel: nil, badge: nil, badgeLabel: nil, icon: "mail", avatar: nil, glyph: nil,
        expanded: nil, selected: nil, ancestor: nil, emphasized: nil, starred: nil, presence: nil, accessories: nil,
        commands: [MenuCommand(id: connectID + "#open", label: L("Connect email"), role: "select", icon: nil,
          danger: nil, disabled: false, items: nil)],
        context: nil, reorder: nil, reorderGroup: nil)
      inboxRows.append(connectEntry)
    } else {
      let accountRowIDs = orderedAccounts.map { "inbox:mail:" + mailAccountKey($0) }
      for (index, account) in orderedAccounts.enumerated() {
        let key = mailAccountKey(account)
        let rowID = "inbox:mail:" + key
        let source = account["source"].text
        let accountID = account.id
        let accountScope = account["scope"].text
        let encodedAccountID = encodedSegment(accountID)
        let settingsPath = source == "mailbox"
          ? (accountScope == "personal"
            ? "/settings/accounts/mailbox:" + encodedAccountID
            : "/admin/connections/mailbox:" + encodedAccountID)
          : "/settings/accounts/comms:" + encodedAccountID
        let summary = summaryByKey[key]
        let unreadCount = summary?["unreadCount"].count ?? 0
        let accountStatus = account["status"].text
        let summaryStatus = summary?["status"].text ?? (accountStatus == "active" ? "ok" : accountStatus)
        let title = account["label"].text.nilIfEmpty ?? account["address"].text
        let address = account["address"].text
        let hint = address != title ? address : nil
        let isOpen = expandedInbox.contains(rowID)
        var accessories: [MenuAccessory] = []
        if account["scope"].text == "personal" {
          accessories.append(MenuAccessory(label: L("Only you"), text: nil, icon: "lock", warning: nil, progress: nil))
        }
        if accountStatus == "needs_reauthorization" || summaryStatus == "needs_reauthorization" {
          accessories.append(MenuAccessory(label: L("Needs reauthorization"), text: L("Reconnect"),
            icon: "shieldAlert", warning: true, progress: nil))
        } else if summaryStatus == "degraded" || accountStatus == "disabled" {
          accessories.append(MenuAccessory(label: L("Connection issue"), text: L("Degraded"),
            icon: "circleAlert", warning: true, progress: nil))
        }
        let mailPath = "/channels/inbox/mail/" + encodedSegment(source) + "/" + encodedSegment(accountID)
        let openCommand = MenuCommand(id: rowID + "#open", label: title, role: "select", icon: nil, danger: nil,
          disabled: false, items: nil)
        actions[rowID + "#open"] = .open(.path(mailPath))
        let toggleLabel = String(format: L(isOpen ? "Collapse %@" : "Expand %@"), title)
        let toggleCommand = MenuCommand(id: rowID + "#toggle", label: toggleLabel, role: "disclosure", icon: nil,
          danger: nil, disabled: false, items: nil)
        actions[rowID + "#toggle"] = .toggleInbox(rowID)

        var reorder: MenuReorder?
        if orderedAccounts.count > 1 {
          var moveActions: [MenuMove] = []
          if index > 0 { moveActions.append(MenuMove(label: L("Move up"), target: accountRowIDs[index - 1])) }
          if index + 1 < orderedAccounts.count {
            moveActions.append(MenuMove(label: L("Move down"), target: accountRowIDs[index + 1]))
          }
          let position = String(format: L("%lld of %lld"), Int64(index + 1), Int64(orderedAccounts.count))
          reorder = MenuReorder(label: title, position: position, actions: moveActions)
        }
        let (unreadText, unreadLabel) = badge(unreadCount)
        let entry = MenuEntry(
          id: rowID, kind: "row", depth: 1, title: title, hint: hint, count: nil, countLabel: nil,
          unread: unreadText, unreadLabel: unreadLabel, badge: nil, badgeLabel: nil,
          icon: nil, avatar: nil, glyph: providerGlyph(source), expanded: isOpen, selected: nil, ancestor: nil,
          emphasized: unreadCount > 0 ? true : nil, starred: nil, presence: nil,
          accessories: accessories.isEmpty ? nil : accessories,
          commands: [openCommand, toggleCommand], context: nil,
          reorder: reorder, reorderGroup: orderedAccounts.count > 1 ? "inbox:mail" : nil)
        inboxRows.append(entry)

        var itemMenu: [MenuContextItem] = []
        if account["canSend"].yes && accountStatus == "active" {
          actions[rowID + "#compose"] = .open(.path(mailPath + "/compose"))
          itemMenu.append(MenuContextItem(id: rowID + "#compose", label: L("New email"), symbol: "square.and.pencil"))
        }
        actions[rowID + "#refresh"] = .refreshMail
        itemMenu.append(MenuContextItem(id: rowID + "#refresh", label: L("Refresh mailboxes"), symbol: "arrow.clockwise"))
        if accountStatus == "needs_reauthorization" || summaryStatus == "needs_reauthorization" {
          actions[rowID + "#reconnect"] = .web(settingsPath)
          itemMenu.append(MenuContextItem(id: rowID + "#reconnect", label: L("Reconnect mailbox"),
            symbol: "exclamationmark.shield"))
        }
        actions[rowID + "#settings"] = .web(settingsPath)
        itemMenu.append(MenuContextItem(id: rowID + "#settings", label: L("Mailbox settings"), symbol: "gearshape"))
        context[rowID] = itemMenu

        if isOpen {
          let folders = mailFolders[key] ?? []
          if folders.isEmpty {
            inboxRows.append(row(rowID + ":folder:INBOX", title: L("Inbox"), depth: 2, icon: "inbox",
              unread: unreadCount, emphasized: unreadCount > 0, to: .path(mailPath + "?folder=INBOX")))
          } else {
            for folder in folders where folder["selectable"].yes || folder["role"].text == "inbox" {
              let folderID = folder.id
              let role = folder["role"].text
              let fUnread = folder["unreadCount"].count
              inboxRows.append(row(rowID + ":folder:" + folderID, title: folderTitle(folder), depth: 2,
                icon: folderIcon(role), unread: fUnread, emphasized: fUnread > 0,
                to: .path(mailPath + "?folder=" + encodedQuery(folderID))))
            }
          }
        }
      }
    }

    // Threads (always visible in INBOX).
    let threadsID = "inbox:threads"
    inboxRows.append(contextual(
      row(threadsID, title: L("Threads"), depth: 1, icon: "threads", unread: threadsUnread,
        emphasized: threadsUnread > 0, to: .path("/channels/inbox/threads")),
      read: .threads, pending: threadsUnread))

    // Unread Projects (only when unreadCount > 0).
    for project in inboxUnread["projects"].items where project["unreadCount"].count > 0 {
      let projectID = project["projectId"].text
      let rowID = "inbox:project:" + projectID
      let projectName = project["name"].text
      let projectUnreadCount = project["unreadCount"].count
      let emoji = project["icon"].text
      let picture = project["pictureUrl"].text
      let children = project["channels"].items.filter { $0["unreadCount"].count > 0 }
      let isOpen = expandedInbox.contains(rowID)
      let openCmd = MenuCommand(id: rowID + "#open", label: projectName, role: "select", icon: nil, danger: nil,
        disabled: false, items: nil)
      actions[rowID + "#open"] = .open(.path("/channels/inbox/projects/" + encodedSegment(projectID)))
      var cmds = [openCmd]
      if !children.isEmpty {
        let toggleLabel = String(format: L(isOpen ? "Collapse %@" : "Expand %@"), projectName)
        cmds.append(MenuCommand(id: rowID + "#toggle", label: toggleLabel, role: "disclosure", icon: nil, danger: nil,
          disabled: false, items: nil))
        actions[rowID + "#toggle"] = .toggleInbox(rowID)
      }
      let (unreadText, unreadLabel) = badge(projectUnreadCount)
      let entry = MenuEntry(
        id: rowID, kind: "row", depth: 1, title: projectName, hint: nil, count: nil, countLabel: nil,
        unread: unreadText, unreadLabel: unreadLabel, badge: nil, badgeLabel: nil,
        icon: emoji.isEmpty && picture.isEmpty ? "folder" : nil, avatar: picture.nilIfEmpty, glyph: emoji.nilIfEmpty,
        expanded: children.isEmpty ? nil : isOpen, selected: nil, ancestor: nil, emphasized: true, starred: nil,
        presence: nil, accessories: nil, commands: cmds, context: nil, reorder: nil, reorderGroup: nil)
      inboxRows.append(contextual(entry, read: .inboxProject(projectID), pending: projectUnreadCount))
      if isOpen {
        for child in children {
          let channelID = child["channelId"].text
          let childRowID = rowID + ":channel:" + channelID
          inboxRows.append(contextual(
            row(childRowID, title: child["label"].text, depth: 2, icon: "channel",
              unread: child["unreadCount"].count, emphasized: true, hint: child["preview"].text.nilIfEmpty,
              to: .path(child["href"].text)),
            read: .inboxChannel(channelID), pending: child["unreadCount"].count))
        }
      }
    }

    // Unread Direct messages (only when directUnreadTotal > 0).
    let directUnread = inboxUnread["directUnreadTotal"].count
    if directUnread > 0 {
      let directID = "inbox:direct"
      let directChildren = inboxUnread["direct"].items.filter { $0["unreadCount"].count > 0 }
      let isOpen = expandedInbox.contains(directID)
      let openCmd = MenuCommand(id: directID + "#open", label: L("Direct"), role: "select", icon: nil, danger: nil,
        disabled: false, items: nil)
      actions[directID + "#open"] = .open(.path("/channels/inbox/direct"))
      var cmds = [openCmd]
      if !directChildren.isEmpty {
        let toggleLabel = String(format: L(isOpen ? "Collapse %@" : "Expand %@"), L("Direct"))
        cmds.append(MenuCommand(id: directID + "#toggle", label: toggleLabel, role: "disclosure", icon: nil,
          danger: nil, disabled: false, items: nil))
        actions[directID + "#toggle"] = .toggleInbox(directID)
      }
      let (unreadText, unreadLabel) = badge(directUnread)
      let entry = MenuEntry(
        id: directID, kind: "row", depth: 1, title: L("Direct"), hint: nil, count: nil, countLabel: nil,
        unread: unreadText, unreadLabel: unreadLabel, badge: nil, badgeLabel: nil, icon: "message", avatar: nil,
        glyph: nil, expanded: directChildren.isEmpty ? nil : isOpen, selected: nil, ancestor: nil, emphasized: true,
        starred: nil, presence: nil, accessories: nil, commands: cmds, context: nil, reorder: nil, reorderGroup: nil)
      inboxRows.append(contextual(entry, read: .inboxDirect, pending: directUnread))
      if isOpen {
        for child in directChildren {
          let channelID = child["channelId"].text
          inboxRows.append(contextual(
            row(directID + ":channel:" + channelID, title: child["label"].text, depth: 2, icon: "message",
              unread: child["unreadCount"].count, emphasized: true, hint: child["preview"].text.nilIfEmpty,
              to: .path(child["href"].text)),
            read: .inboxChannel(channelID), pending: child["unreadCount"].count))
        }
      }
    }

    // Unread Standalone Shared channels (only when sharedUnreadTotal > 0).
    let sharedUnread = inboxUnread["sharedUnreadTotal"].count
    if sharedUnread > 0 {
      let sharedID = "inbox:shared"
      let sharedChildren = inboxUnread["shared"].items.filter { $0["unreadCount"].count > 0 }
      let isOpen = expandedInbox.contains(sharedID)
      let openCmd = MenuCommand(id: sharedID + "#open", label: L("Shared"), role: "select", icon: nil, danger: nil,
        disabled: false, items: nil)
      actions[sharedID + "#open"] = .open(.path("/channels/inbox/shared"))
      var cmds = [openCmd]
      if !sharedChildren.isEmpty {
        let toggleLabel = String(format: L(isOpen ? "Collapse %@" : "Expand %@"), L("Shared"))
        cmds.append(MenuCommand(id: sharedID + "#toggle", label: toggleLabel, role: "disclosure", icon: nil,
          danger: nil, disabled: false, items: nil))
        actions[sharedID + "#toggle"] = .toggleInbox(sharedID)
      }
      let (unreadText, unreadLabel) = badge(sharedUnread)
      let entry = MenuEntry(
        id: sharedID, kind: "row", depth: 1, title: L("Shared"), hint: nil, count: nil, countLabel: nil,
        unread: unreadText, unreadLabel: unreadLabel, badge: nil, badgeLabel: nil, icon: "channel", avatar: nil,
        glyph: nil, expanded: sharedChildren.isEmpty ? nil : isOpen, selected: nil, ancestor: nil, emphasized: true,
        starred: nil, presence: nil, accessories: nil, commands: cmds, context: nil, reorder: nil, reorderGroup: nil)
      inboxRows.append(contextual(entry, read: .inboxShared, pending: sharedUnread))
      if isOpen {
        for child in sharedChildren {
          let channelID = child["channelId"].text
          inboxRows.append(contextual(
            row(sharedID + ":channel:" + channelID, title: child["label"].text, depth: 2, icon: "channel",
              unread: child["unreadCount"].count, emphasized: true, hint: child["preview"].text.nilIfEmpty,
              to: .path(child["href"].text)),
            read: .inboxChannel(channelID), pending: child["unreadCount"].count))
        }
      }
    }

    let inboxCombinedUnread = totalMailUnread + threadsUnread + inboxUnread["projectsUnreadTotal"].count
      + directUnread + sharedUnread
    let inboxCreate = sendableAccount != nil ? ("mail-compose", L("New email")) : ("mail-connect", L("Connect email"))
    section("inbox", L("Inbox"), unread: inboxCombinedUnread, icon: "inbox", create: inboxCreate, rows: inboxRows)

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
          } else if let item = productAssistants.first(where: { $0.room.id == room.id }) {
            listed = productAssistantRow(item, prefix: "starred:")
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
          let room = channels.first { $0["type"].text == "dm" && agent.servesChannel($0.id) }
          let picture = agentPicture(agent)
          starredOrder.append(.rows([contextual(row("starred:agent:" + agent.id, title: agentName(agent), depth: 1,
            icon: picture.icon, avatar: picture.avatar, glyph: picture.glyph, unread: unread(room),
            presence: agentPresence(agent),
            to: room.map { Destination.path("/channels/" + $0.id) } ?? Destination.agent(agentID: agent.id)),
            read: room.map { HomeReadScope.messages(channels: [$0.id], projects: []) }, star: ("agent", agent.id, room?.id))]))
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
        read: readScope(for: starredRows), rows: starredRows)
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
      create: ("project", L("Create project")),
      read: visibleProjects.isEmpty ? nil : .messages(channels: [], projects: visibleProjects.map { $0.0.id }),
      rows: projectEntries)

    // Shared channels.
    let shared = standalone.filter { !starredChannels.contains($0.id) }.sorted(by: byCreation)
    let sharedRows = shared.map { roomRow($0, depth: 1) } + lockedRows(nil, listed: shared, depth: 1)
    section("channels", L("Shared channels"), unread: shared.map(unread).reduce(0, +),
      create: ("channel", L("Create channel")),
      read: shared.isEmpty ? nil : .messages(channels: shared.map { $0.id }, projects: []),
      rows: sharedRows.isEmpty ? [note("channels:empty", L("There are no shared channels yet."), depth: 1)] : sharedRows)

    // Direct messages: the assistant, the viewer, agents, groups, then everyone else with a conversation.
    let assistantStarred = starredAgents.contains(assistantAgent.id)
      || assistantRoom.map { starredChannels.contains($0.id) } == true
    let agentRooms = channels.filter {
      $0["type"].text == "dm" && !isAssistantRoom($0) && !$0["isGroupDm"].yes && !isUserDM($0)
        && !productRooms.contains($0.id)
        && (!$0["lastMessageAt"].text.isEmpty || starredChannels.contains($0.id))
    }
    let agentRows = agentRooms.filter { room in
      !starredChannels.contains(room.id)
        && !agents.contains { starredAgents.contains($0.id) && $0.servesChannel(room.id) }
    }.compactMap { agentRow($0) }
    let groupRows = channels.filter { $0["isGroupDm"].yes && !starredChannels.contains($0.id) }.map { groupRow($0) }
    let others = people.dropFirst().filter { person in
      !starredPerson(person.id) && dm(of: person.id).map(listedDM) == true
    }
    var direct: [MenuEntry] = assistantStarred ? [] : [assistantRow()]
    if !starredPerson(viewerID) { direct.append(personRow(people[0])) }
    direct += productAssistants.filter { !starredChannels.contains($0.room.id) }.map { productAssistantRow($0) }
    direct += agentRows + groupRows + others.map { personRow($0) }
    section("dms", L("Direct messages"), unread: total(direct),
      create: ("message", L("Start a new chat")),
      read: readScope(for: direct), rows: direct)

    return ChannelsHomeMenu(column: MenuColumn(id: "channels", label: L("Channels"), entries: entries),
      actions: actions, context: context)
  }

  /// Optimistically decrements/removes unread entries inside `INBOX` when a user marks them read.
  mutating func applyOptimisticMarkRead(_ scope: HomeReadScope) {
    guard case .object(var summary) = inboxUnread else {
      if case .threads = scope { threadsUnread = 0 }
      return
    }
    switch scope {
    case .threads:
      threadsUnread = 0
      summary["threadsUnreadTotal"] = .number(0)
    case .inboxProject(let projectID):
      let existing = summary["projects"]?.items ?? []
      let removed = existing.filter { $0["projectId"].text == projectID }.reduce(0) { $0 + $1["unreadCount"].count }
      let remaining = existing.filter { $0["projectId"].text != projectID }
      summary["projects"] = .array(remaining)
      let currentTotal = summary["projectsUnreadTotal"]?.count ?? 0
      summary["projectsUnreadTotal"] = .number(Double(max(0, currentTotal - removed)))
    case .inboxDirect:
      summary["direct"] = .array([])
      summary["directUnreadTotal"] = .number(0)
    case .inboxShared:
      summary["shared"] = .array([])
      summary["sharedUnreadTotal"] = .number(0)
    case .inboxChannel(let channelID):
      var removedFromProjects = 0
      let updatedProjects: [ChatValue] = (summary["projects"]?.items ?? []).compactMap { project in
        guard case .object(var projObj) = project else { return nil }
        let chans = projObj["channels"]?.items ?? []
        let matched = chans.filter { $0["channelId"].text == channelID }.reduce(0) { $0 + $1["unreadCount"].count }
        removedFromProjects += matched
        let keptChans = chans.filter { $0["channelId"].text != channelID }
        let nextProjUnread = max(0, (projObj["unreadCount"]?.count ?? 0) - matched)
        guard nextProjUnread > 0, !keptChans.isEmpty else { return nil }
        projObj["channels"] = .array(keptChans)
        projObj["unreadCount"] = .number(Double(nextProjUnread))
        return .object(projObj)
      }
      summary["projects"] = .array(updatedProjects)
      summary["projectsUnreadTotal"] = .number(Double(max(0, (summary["projectsUnreadTotal"]?.count ?? 0) - removedFromProjects)))

      let directChans = summary["direct"]?.items ?? []
      let removedDirect = directChans.filter { $0["channelId"].text == channelID }.reduce(0) { $0 + $1["unreadCount"].count }
      summary["direct"] = .array(directChans.filter { $0["channelId"].text != channelID })
      summary["directUnreadTotal"] = .number(Double(max(0, (summary["directUnreadTotal"]?.count ?? 0) - removedDirect)))

      let sharedChans = summary["shared"]?.items ?? []
      let removedShared = sharedChans.filter { $0["channelId"].text == channelID }.reduce(0) { $0 + $1["unreadCount"].count }
      summary["shared"] = .array(sharedChans.filter { $0["channelId"].text != channelID })
      summary["sharedUnreadTotal"] = .number(Double(max(0, (summary["sharedUnreadTotal"]?.count ?? 0) - removedShared)))
    case .messages:
      break
    }
    inboxUnread = .object(summary)
  }
}

extension Notification.Name {
  static let nessieMailDidMutate = Notification.Name("works.nessie.mail.didMutate")
}

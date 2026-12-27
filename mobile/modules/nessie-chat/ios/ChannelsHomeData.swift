import Foundation

/// What the Channels home shows, read from the API with the native session and composed by the same rules as
/// the web Channels menu (docs/plans/2026-11-26-native-channels-home.md, "Data sources"). The menu built from
/// it, and what each of its rows does, is in `ChannelsHome.swift`.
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
  /// The room list with archived rooms in it, read only while Archived channels is open: nil until
  /// it has been read.
  var archivedChannels: [ChatValue]?
  var archivedChannelsFailed = false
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
            $0["systemChannelType"].text == "external_agent" && $0["label"].text == product["name"].text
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
    guard let value = try? await api.get("/api/v1/agents/" + agent.id + "/availability") else { return nil }
    // A built-in agent has a dot only once it runs on somebody's computer.
    guard runsLocally(agent) || !value["inference"]["provider"].text.isEmpty else { return nil }
    guard let until = chatDate(value["validUntil"].text) else {
      return Availability(state: "unknown", until: .distantFuture)
    }
    return Availability(state: value["availability"].text, until: until)
  }

  static func read(_ api: ChatAPI) async throws -> Self {
    async let mailAccounts = try? api.get("/api/v1/comms/mail/accounts")
    do {
      let bundle = try await api.get("/api/v1/messaging/channels/home")
      var data = Self()
      data.me = bundle["me"]
      data.channels = bundle["channels"].items
      data.projects = bundle["projects"].items
      data.users = bundle["users"].items
      data.agents = bundle["agents"].items
      data.favorites = bundle["favorites"].items
      data.assistant = bundle["assistant"]
      data.locked = bundle["locked"].items
      data.attention = bundle["attention"]
      data.mailAccounts = await mailAccounts?.items ?? []
      data.inboxUnread = bundle["inboxUnread"]
      data.threadsUnread = data.inboxUnread["threadsUnreadTotal"].count
      data.presence = Self.presenceByUser(bundle["presence"])
      data.products = bundle["products"].items
      return data
    } catch let failure as ChatFailure where [400, 404, 405].contains(failure.status) {
      // An older server takes “home” for the id of a channel and calls it malformed.
      return try await readLegacy(api, mailAccounts: await mailAccounts?.items ?? [])
    }
  }

  static func readMailSummary(_ api: ChatAPI) async -> ChatValue? {
    try? await api.get("/api/v1/comms/mail/accounts/summary")
  }

  private static func readLegacy(_ api: ChatAPI, mailAccounts: [ChatValue]) async throws -> Self {
    async let me = api.get("/api/auth/me")
    async let channels = api.get("/api/v1/messaging/channels")
    async let projects = api.get("/api/v1/tasks/projects")
    async let users = api.get("/api/v1/identity/users")
    async let agents = api.get("/api/v1/agents?scope=all")
    async let favorites = try? api.get("/api/v1/messaging/favorites")
    async let assistant = try? api.get("/api/v1/messaging/personal-assistant")
    async let locked = try? api.get("/api/v1/messaging/channels/locked")
    async let attention = try? api.get("/api/v1/messaging/alerts/summary")
    async let inboxUnread = try? api.get("/api/v1/messaging/channels/inbox/unread")
    async let presence = try? api.get("/api/v1/identity/presence")
    async let products = try? api.get("/api/v1/integrations/products")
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
    data.mailAccounts = mailAccounts
    data.inboxUnread = await inboxUnread ?? .null
    data.threadsUnread = data.inboxUnread["threadsUnreadTotal"].count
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
  /// A settings address, opened like any other destination.
  case web(String)
  case tree(ChannelsTreeCommand)
}

/// The home's rows as the menu column draws them, and what each control does.
struct ChannelsHomeMenu {
  var column: MenuColumn
  var actions: [String: HomeAction]
  /// What a long press on a row offers, by row, as the web's row menu does.
  var context: [String: [MenuContextItem]] = [:]
  /// The agents whose conversations stand open under their rows.
  var branches: [ChannelsTreeHost] = []
}

extension ChannelsHomeData {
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

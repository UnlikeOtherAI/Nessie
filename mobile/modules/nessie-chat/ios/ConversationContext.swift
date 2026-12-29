import Foundation

/// An agent-linked call started from a shared conversation, as the header reads it.
struct ConversationCall: Hashable {
  struct Invite: Hashable, Identifiable {
    let id: String
    let name: String
    /// `ringing`, `accepted`, `declined`, `missed` or `cancelled`.
    let state: String
  }

  let id: String
  let status: String
  let meetingURL: String?
  let startedByID: String
  let startedBy: String
  let provider: String
  let invites: [Invite]

  init?(_ value: ChatValue) {
    guard !value.id.isEmpty, ["ringing", "active"].contains(value["status"].text) else { return nil }
    id = value.id
    status = value["status"].text
    meetingURL = value["meetingUri"].text.isEmpty ? nil : value["meetingUri"].text
    startedByID = value["startedById"].text
    startedBy = value["startedByDisplayName"].text
    provider = value["provider"].text
    invites = value["invites"].items.map {
      Invite(id: $0["userId"].text, name: $0["displayName"].text, state: $0["state"].text)
    }
  }

  func canFinish(viewerID: String) -> Bool {
    guard !viewerID.isEmpty else { return false }
    return startedByID == viewerID
      || (status == "active" && invites.contains { $0.id == viewerID && $0.state == "accepted" })
  }

  /// A product's own name is the same in every language.
  var providerName: String {
    switch provider {
    case "google_meet": "Google Meet"
    case "microsoft_teams": "Microsoft Teams"
    default: "Jitsi"
    }
  }

  /// Only the page's own `https` meeting address is ever opened.
  var url: URL? {
    meetingURL.flatMap(URL.init(string:)).flatMap { $0.scheme == "https" ? $0 : nil }
  }
}

/// What the header knows only after reading the server: the thread's own record, who is in the
/// room, whether follow-ups are pending, whether a voice call is offered and whether a call runs.
struct ConversationExtras: Hashable {
  var conversation: ChatValue?
  var memberCount: Int?
  var hasReminders = false
  var voiceAvailable = false
  var call: ConversationCall?
  var callStarting = false
  var moving = false
  var renaming = false
  var savingStar = false
}

/// The conversation a page shows, and what its viewer may do with it. Each rule is the web
/// header's (`ChannelHeader`, `channel-room-controls`, `channel-tabs`), so the two cannot disagree.
struct ConversationContext {
  let channel: ChatValue
  let directory: ChatDirectory
  let thread: String

  var me: ChatValue { directory.me }
  var userID: String { me["user"].id }
  /// Who may change the team's call provider, as the web decides for its link.
  var canManageCallSettings: Bool { me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) } }
  var isAssistant: Bool { directory.assistant["channel"].id == channel.id }
  var isDirect: Bool { channel["type"].text == "dm" }
  /// A standard channel that is not a system one: the only place agents are placed and people added.
  var isRoom: Bool { channel["type"].text == "standard" && channel["systemChannelType"].text.isEmpty }
  var isMember: Bool { isRoom ? channel["viewerIsMember"].yes : true }
  var canManage: Bool { isRoom && channel["viewerCanManage"].yes }
  var shouldJoin: Bool { isRoom && channel["visibility"].text == "public" && !isMember }
  var isMuted: Bool { channel["muted"].yes }
  var isArchived: Bool { !channel["archivedAt"].text.isEmpty }
  var canOpenDetails: Bool { channel["scope"].text != "clients" && !isAssistant }
  var boundAgents: [ChatValue] {
    directory.agents.filter { $0.servesChannel(channel.id) }
  }

  /// The one agent this conversation is with (`resolveConversationAgent`): none in a room.
  var agent: ChatValue? {
    guard isDirect || isAssistant else { return nil }
    if isAssistant || !channel["isGroupDm"].yes { return directAgent }
    return boundAgents.count == 1 ? boundAgents.first : nil
  }

  var directAgent: ChatValue? { directory.agent(for: channel) }

  func direct(_ extras: ConversationExtras) -> DirectConversation? {
    DirectConversation(room: channel, thread: thread, agent: directAgent, record: extras.conversation)
  }

  /// A private home with an agent: the one place its owner's to-dos are private by default.
  var isPrivateHome: Bool {
    isDirect && channel["visibility"].text == "private" && !channel["isGroupDm"].yes
      && channel["dmUserId"].text.isEmpty
  }

  func voiceAgent() -> ChatValue? { agent }

  func voiceCallSupported(_ extras: ConversationExtras) -> Bool {
    (isAssistant || agent != nil) && !thread.isEmpty && extras.voiceAvailable
  }

  /// A conversation's own title replaces the room's name once the thread's record says it has one.
  func title(default fallback: String, extras: ConversationExtras) -> String {
    guard let record = extras.conversation, !record["isGeneral"].yes else { return fallback }
    return ConversationRules.title(record)
  }

  /// Whoever started the conversation, or anyone who may manage its room. The room's own
  /// thread takes the room's name and is never renamed here.
  func canRename(_ extras: ConversationExtras) -> Bool {
    guard let record = extras.conversation, !record["isGeneral"].yes else { return false }
    return record["startedByUserId"].text == userID || channel["viewerCanManage"].yes
  }
}

extension ChatPageIdentity {
  /// Nil unless this page is a room's or an agent's conversation, where the full header applies.
  /// Reply routes do not show the tab strip but still need the parent thread verified.
  var transcriptContext: ConversationContext? {
    guard let directory, let channel, root != nil else { return conversationContext }
    return ConversationContext(channel: channel, directory: directory, thread: thread)
  }

  var conversationContext: ConversationContext? {
    guard let directory, let channel, root == nil,
      parts.count == 2 || (parts.count == 4 && parts[2] == "threads")
    else { return nil }
    return ConversationContext(channel: channel, directory: directory, thread: thread)
  }
}

extension ChatDirectory {
  /// The same directory with one channel's record read again after the person changed it.
  func replacing(channel fresh: ChatValue) -> ChatDirectory {
    ChatDirectory(
      me: me, channels: channels.map { $0.id == fresh.id ? fresh : $0 }, agents: agents,
      assistant: assistant, mentions: mentions)
  }
}

extension ConversationContext {
  /// The header's controls in the web header's order of priority (Join 100, star 90, rename 85,
  /// reminders and members 80, details 60, agent page 55, call 50, search 40), then the controls
  /// the web keeps in Details: notifications, archive and leave.
  func barItems(starred: Bool?, extras: ConversationExtras) -> [ConversationBarItem] {
    var items: [ConversationBarItem] = []
    if shouldJoin {
      items.append(ConversationBarItem(command: .join, title: L("Join"), symbol: nil, priority: 100, primary: true))
    }
    if let on = starred {
      items.append(ConversationBarItem(
        command: .favorite, title: L(on ? "Remove from Starred" : "Add to Starred"),
        symbol: on ? "star.fill" : "star", priority: 90, disabled: extras.savingStar))
    }
    if canRename(extras) {
      items.append(ConversationBarItem(
        command: .rename, title: L("Rename"), symbol: "pencil", priority: 85, disabled: extras.renaming))
    }
    if direct(extras)?.offersMove == true {
      items.append(ConversationBarItem(
        command: .moveUpdates, title: L("Move updates to a new conversation"), symbol: "arrow.up.right",
        priority: 20, disabled: extras.moving))
    }
    if extras.hasReminders && canOpenDetails {
      items.append(ConversationBarItem(
        command: .reminders, title: L("Follow-up reminders"), symbol: "bell", priority: 80))
    }
    if !isDirect && !isAssistant {
      let count = extras.memberCount.map { " (" + String($0 + boundAgents.count) + ")" } ?? ""
      items.append(ConversationBarItem(
        command: .people, title: L("People") + count, symbol: "person.2", priority: 80))
    }
    if canOpenDetails {
      items.append(ConversationBarItem(
        command: .details, title: L("Channel information"), symbol: "gearshape", priority: 60))
    }
    if agent != nil {
      items.append(ConversationBarItem(
        command: .agent, title: L("About this agent"), symbol: "sparkles", priority: 55))
    }
    items += callItems(extras)
    items.append(ConversationBarItem(
      command: .search, title: L("Search messages"), symbol: "magnifyingglass", priority: 40))
    items += settingsItems()
    return items
  }

  private func callItems(_ extras: ConversationExtras) -> [ConversationBarItem] {
    if voiceCallSupported(extras) {
      // Only the Personal Assistant's conversation calls "your assistant"; any other agent takes a voice call.
      let title = L(isAssistant ? "Call your assistant" : "Voice call")
      return [ConversationBarItem(command: .call, title: title, symbol: "phone", priority: 50)]
    }
    guard !isAssistant else { return [] }
    var items: [ConversationBarItem] = []
    if extras.call != nil {
      // As on the web, the call button of a running call raises its controls.
      items.append(ConversationBarItem(command: .call, title: L("Join call"), symbol: "phone.fill", priority: 50))
    } else {
      let eligible = (extras.memberCount ?? 0) >= 2
      let title = extras.callStarting
        ? L("Starting call…")
        : (eligible ? L("Start a call") : L("You can only start a call with humans for now"))
      items.append(ConversationBarItem(
        command: .call, title: title, symbol: "phone", priority: 50, disabled: !eligible || extras.callStarting))
    }
    return items
  }

  private func settingsItems() -> [ConversationBarItem] {
    var items: [ConversationBarItem] = []
    // A room with mandatory announcements has nothing to mute: its administrators' posts always arrive.
    if isMember && !channel["mandatoryAnnouncements"].yes {
      items.append(ConversationBarItem(
        command: .mute, title: L("Mute this conversation"), symbol: "bell.slash", priority: 30, checked: isMuted))
    }
    if canManage {
      items.append(ConversationBarItem(
        command: .archive, title: L(isArchived ? "Unarchive" : "Archive"), symbol: "archivebox", priority: 20))
    }
    // A dashboard's conversation takes its audience from the dashboard, and the server refuses
    // to change its members, so there is nothing to leave (`canLeaveChannel` on the web).
    if isRoom && isMember && channel["dashboardId"].text.isEmpty {
      items.append(ConversationBarItem(
        command: .leave, title: L("Leave channel"), symbol: "rectangle.portrait.and.arrow.right",
        priority: 10, destructive: true))
    }
    return items
  }
}

extension ChatPageIdentity {
  /// The header for any page that belongs to a channel: the full one on a conversation, and on
  /// its files, search and replies the four controls that still apply.
  func bar(me: ChatValue, favorites: [ChatValue], extras: ConversationExtras = ConversationExtras())
    -> ChatPageBarState
  {
    let starred = starTarget?.isStarred(me: me, favorites: favorites)
    if let context = conversationContext {
      return ChatPageBarState(
        title: context.title(default: title, extras: extras),
        items: context.barItems(starred: starred, extras: extras))
    }
    var items: [ConversationBarItem] = []
    if let on = starred {
      items.append(ConversationBarItem(
        command: .favorite, title: L(on ? "Remove from Starred" : "Add to Starred"),
        symbol: on ? "star.fill" : "star", priority: 90, disabled: extras.savingStar))
    }
    if searchPath != nil {
      items.append(ConversationBarItem(
        command: .search, title: L("Search messages"), symbol: "magnifyingglass", priority: 40))
    }
    if infoPath != nil && !isInfoRoute {
      items.append(ConversationBarItem(
        command: .details, title: L("Channel information"), symbol: "gearshape", priority: 60))
    }
    return ChatPageBarState(title: title, items: items)
  }
}

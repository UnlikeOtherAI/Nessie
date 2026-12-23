import NessieUI
import SwiftUI

/// One of the person's chats (`admin/src/family/chat/chat-list.ts`). A chat is an existing
/// conversation: the family chat is the team's main room, a group chat is any other room or group
/// conversation the person is in, and a one-to-one chat is a direct message with a person or with
/// a helper. Nothing here reads a name to decide what a row is.
struct FamilyChat: Identifiable, Equatable {
  enum Kind { case family, group, person, helper }

  let channel: ChatValue
  let kind: Kind
  /// The other people in it, for its default name.
  let people: [ChatValue]
  let helpers: [ChatValue]
  /// The person's own assistant's chat: drawn as the family's Nessie.
  let personalAssistant: Bool

  var id: String { channel.id }
  var unread: Int { channel["unreadCount"].count }
  /// When it last moved: its newest message, or when it was made.
  var lastActivity: String {
    let last = channel["lastMessageAt"].text
    return last.isEmpty ? channel["createdAt"].text : last
  }
}

enum FamilyChats {
  /// Rooms and conversations that belong to another surface are not chats, and neither are the
  /// homes of the app's own work agents: every system conversation but the person's assistant's.
  private static func isChat(_ channel: ChatValue) -> Bool {
    let system = channel["systemChannelType"].text
    return channel["archivedAt"].text.isEmpty && channel["dashboardId"].text.isEmpty
      && channel["scope"].text != "clients" && (system.isEmpty || system == "personal_assistant")
      && (channel["type"].text == "dm" || channel["viewerIsMember"].yes)
  }

  private static func kind(_ channel: ChatValue, main: String?, helpers: [ChatValue]) -> FamilyChat.Kind {
    if channel.id == main { return .family }
    if channel["type"].text == "standard" || channel["isGroupDm"].yes { return .group }
    if !channel["systemChannelType"].text.isEmpty || !helpers.isEmpty { return .helper }
    return channel["dmUserId"].text.isEmpty ? .group : .person
  }

  private static func isIn(_ member: ChatValue, _ channel: String) -> Bool {
    member["channelIds"].items.contains { $0.text == channel }
  }

  /// The family chat first, then every other chat, newest first.
  static func build(
    channels: [ChatValue], users: [ChatValue], agents: [ChatValue], viewer: String, assistantChannel: String
  ) -> [FamilyChat] {
    let main = FamilyHousehold.mainChat(channels)?.id
    return channels.filter(isChat).map { channel -> FamilyChat in
      let helpers = agents.filter { isIn($0, channel.id) }
      let direct = channel["type"].text == "dm" ? channel["dmUserId"].text : ""
      let others = direct.isEmpty
        ? users.filter { $0.id != viewer && isIn($0, channel.id) } : users.filter { $0.id == direct }
      return FamilyChat(
        channel: channel, kind: kind(channel, main: main, helpers: helpers), people: others, helpers: helpers,
        personalAssistant: (!assistantChannel.isEmpty && channel.id == assistantChannel)
          || channel["systemChannelType"].text == "personal_assistant")
    }.sorted { left, right in
      if left.kind == .family || right.kind == .family { return left.kind == .family && right.kind != .family }
      return left.lastActivity != right.lastActivity ? left.lastActivity > right.lastActivity : left.id < right.id
    }
  }

  private static func firstName(_ user: ChatValue) -> String {
    let first = user["displayName"].text.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
    return first.isEmpty ? familyText("chat.someone") : first
  }

  /// What a chat is called. A name the family gave it is the room's topic, free text in any
  /// language; a chat nobody named is called by who is in it.
  static func name(_ chat: FamilyChat) -> String {
    let given = chat.channel["topic"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    let label = chat.channel["label"].text
    switch chat.kind {
    case .family: return given.isEmpty ? familyText("chat.familyChat") : given
    case _ where chat.personalAssistant: return familyText("chat.nessie")
    case .person:
      let person = chat.people.first?["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      return person.isEmpty ? label : person
    case .helper:
      let helper = chat.helpers.first?["name"].text ?? ""
      return helper.isEmpty ? label : helper
    case .group:
      if !given.isEmpty { return given }
      let names = chat.people.map(firstName) + chat.helpers.map { $0["name"].text }
      return names.isEmpty ? familyText("chat.you") : names.joined(separator: familyText("chat.listSeparator"))
    }
  }

  /// A message as one line of plain text (`plainLine` in `admin/src/family/chat/last-line.ts`).
  static func plainLine(_ content: String) -> String {
    let line = content.split(whereSeparator: \.isNewline)
      .map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? ""
    return line
      .replacingOccurrences(of: #"^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)"#, with: "", options: .regularExpression)
      .replacingOccurrences(of: #"!?\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
      .replacingOccurrences(of: #"(\*\*|__|`|~~)"#, with: "", options: .regularExpression)
      .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespaces)
  }

  /// The line a chat's row shows: its newest readable message and who wrote it. A message this
  /// person may not read, or a deleted one, shows nothing rather than an older line in its place,
  /// which would say something newer exists.
  static func lastLine(
    _ messages: [ChatValue], chat: FamilyChat, agents: [ChatValue], viewer: String
  ) -> String {
    let none = familyText("chat.lastLine.none")
    guard let newest = messages.last(where: { $0["role"].text != "system" && $0["rootMessageId"].text.isEmpty }),
      newest["deletedAt"].text.isEmpty, !newest["restricted"].yes
    else { return none }
    let plain = plainLine(chatMessageText(newest))
    if plain.isEmpty, newest["attachmentCount"].count < 1 { return none }
    let text = plain.isEmpty ? familyText("chat.lastLine.file") : plain
    let agent = newest["agentId"].text
    let author = newest["userId"].text.isEmpty ? newest["author"].id : newest["userId"].text
    if agent.isEmpty, author == viewer { return familyText("chat.lastLine.mine", ["text": text]) }
    guard chat.kind == .family || chat.kind == .group else { return text }
    let name = agent.isEmpty
      ? newest["author"]["displayName"].text.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? ""
      : agents.first { $0.id == agent }?["name"].text ?? ""
    return name.isEmpty ? text : familyText("chat.lastLine.theirs", ["name": name, "text": text])
  }
}

/// `/family/chat` — every chat the person is in, in one list: the family chat first, then the
/// rest newest first, each with its name, last line and unread count. New chat stands at the top.
/// A chat opens as the page's own conversation, pushed in the same stack.
struct FamilyChatsPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  private struct Loaded {
    let chats: [FamilyChat]
    let agents: [ChatValue]
    let viewer: String
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var lines: [String: String] = [:]
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        if !loaded.chats.isEmpty {
          NessieSection {
            ForEach(loaded.chats) { chat in row(chat) }
          }
          // A group with a name: without `contain`, the name would replace every row's own.
          .accessibilityElement(children: .contain)
          .accessibilityLabel(familyText("chat.listLabel"))
        }
      })
    })
    .navigationTitle(familyText("chat.title"))
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        NessieIconButton(.plus, label: familyText("chat.newChat"), variant: .plain, size: .compact) {
          navigate(FamilyRoute.newChat)
        }
      }
    }
    .task(id: revision) { await load() }
  }

  private func row(_ chat: FamilyChat) -> some View {
    let name = FamilyChats.name(chat)
    let unread = chat.unread
    return NessieListRow(
      name, subtitle: lines[chat.id], leading: .avatar(NessieAvatar(name: name, icon: icon(chat))),
      accessory: unread > 0 ? .badge(unread) : .chevron, isEmphasized: unread > 0, titleLines: 1,
      subtitleLines: 1
    ) { navigate(FamilyRoute.conversation(chat.id)) }
    .accessibilityValue(unread > 0 ? familyCount("chat.unread", unread) : "")
  }

  /// A person's chat shows their initials; every other kind says what it is.
  private func icon(_ chat: FamilyChat) -> NessieIconName? {
    switch chat.kind {
    case .family: return .home
    case .group: return .users
    case .helper: return chat.personalAssistant ? .sparkles : .bot
    case .person: return nil
    }
  }

  /// The person's own assistant's chat, when they have one. Reading it never makes one.
  private func assistantChannel() async -> String {
    (try? await api.get("/api/v1/messaging/personal-assistant"))?["channel"].id ?? ""
  }

  @MainActor private func load() async {
    do {
      async let users = try? api.get("/api/v1/identity/users")
      async let agents = try? api.get("/api/v1/agents?scope=all")
      async let assistant = assistantChannel()
      let channels = try await api.get("/api/v1/messaging/channels").items
      let helpers = await agents?.items ?? []
      let chats = FamilyChats.build(
        channels: channels, users: await users?.items ?? [], agents: helpers, viewer: api.userID,
        assistantChannel: await assistant)
      guard !Task.isCancelled, api.isActive else { return }
      let loaded = Loaded(chats: chats, agents: helpers, viewer: api.userID)
      phase = .loaded(loaded)
      await readLines(loaded)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("chat.error"))
    }
  }

  /// Each row's last line, read from the newest page of the chat's own thread.
  @MainActor private func readLines(_ loaded: Loaded) async {
    await withTaskGroup(of: (String, String?).self) { group in
      for chat in loaded.chats {
        let thread = chat.channel["defaultThreadId"].text
        guard UUID(uuidString: thread) != nil else { continue }
        group.addTask {
          guard let page = try? await ChatTranscriptPage.read(api, thread: thread, root: nil) else {
            return (chat.id, nil)
          }
          return (chat.id, FamilyChats.lastLine(
            page.messages, chat: chat, agents: loaded.agents, viewer: loaded.viewer))
        }
      }
      for await (id, line) in group {
        guard !Task.isCancelled, api.isActive else { return }
        if let line { lines[id] = line }
      }
    }
  }
}

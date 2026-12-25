import NessieFamilyUI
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

/// A chat's picture: the whole family for the family chat, the other person or the helper for a
/// one-to-one chat, and the first two in it for a group chat, one over the other's corner.
struct FamilyChatMark: View {
  @Environment(\.famPalette) private var palette
  let chat: FamilyChat
  let helpers: [FamilyHelper]
  let colours: [String: FamPersonColour]
  let pictures: [String: Image]

  private func disc(_ user: ChatValue, _ size: FamDisc.Size) -> FamDisc {
    FamDisc(
      FamPerson(
        id: user.id, name: user["displayName"].text, colour: colours[user.id] ?? .family, picture: pictures[user.id]),
      size: size)
  }

  @ViewBuilder var body: some View {
    if chat.kind == .family {
      FamDisc(.wholeFamily, size: .large)
    } else if chat.personalAssistant {
      FamilyHelpers.nessie(.md).frame(width: FamSize.discLarge, height: FamSize.discLarge)
    } else if chat.kind == .group, chat.people.count > 1 {
      ZStack {
        disc(chat.people[0], .regular).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        disc(chat.people[1], .regular).background(Circle().fill(palette.page).padding(-2))
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
      }
      .frame(width: FamSize.discLarge, height: FamSize.discLarge)
    } else if let person = chat.people.first {
      disc(person, .large)
    } else if let agent = chat.helpers.first {
      (helpers.first { $0.id == agent.id } ?? FamilyHelper(agent: agent, key: nil)).avatar(.md)
        .frame(width: FamSize.discLarge, height: FamSize.discLarge)
    } else {
      FamDisc(.wholeFamily, size: .large)
    }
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
    let helpers: [FamilyHelper]
    let colours: [String: FamPersonColour]
    let viewer: String
  }

  @State private var pictures: [String: Image] = [:]
  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var lines: [String: String] = [:]
  @State private var revision = 0

  var body: some View {
    FamilyScreen(
      familyText("chat.title"), onRefresh: { await load() },
      actions: { FamilyHeaderAction(familyText("chat.newChat")) { navigate(FamilyRoute.newChat) } },
      content: {
        FamilyLoad(phase: phase, rows: 6, retry: { revision += 1 }, content: { loaded in
          FamRows { ForEach(loaded.chats) { row($0, loaded) } }
            // A group with a name: without `contain`, the name would replace every row's own.
            .accessibilityElement(children: .contain)
            .accessibilityLabel(familyText("chat.listLabel"))
        })
        .nessiePageMargin()
      })
    .task(id: revision) { await load() }
  }

  private func row(_ chat: FamilyChat, _ loaded: Loaded) -> some View {
    let unread = chat.unread
    return FamRow(
      FamilyChats.name(chat), line: lines[chat.id], isNew: unread > 0,
      action: { navigate(FamilyRoute.conversation(chat.id)) },
      mark: {
        FamilyChatMark(chat: chat, helpers: loaded.helpers, colours: loaded.colours, pictures: pictures)
      },
      trailing: { if unread > 0 { FamBadge(unread) } }
    )
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .accessibilityValue(unread > 0 ? familyCount("chat.unread", unread) : "")
  }

  /// The person's own assistant's chat, when they have one. Reading it never makes one.
  private func assistantChannel() async -> String {
    (try? await api.get("/api/v1/messaging/personal-assistant"))?["channel"].id ?? ""
  }

  @MainActor private func load() async {
    do {
      async let users = try? api.get("/api/v1/identity/users")
      async let agents = try? api.get("/api/v1/agents?scope=all")
      async let recruits = try? FamilyHelpers.recruits(api)
      async let roster = try? api.get("/api/v1/tasks/assignees")
      async let assistant = assistantChannel()
      let channels = try await api.get("/api/v1/messaging/channels").items
      let helpers = await agents?.items ?? []
      let people = await users?.items ?? []
      // Colours are given out over the family's own roster, as on every other screen.
      let family = await roster?.items ?? []
      let chats = FamilyChats.build(
        channels: channels, users: people, agents: helpers, viewer: api.userID, assistantChannel: await assistant)
      let shelf = await recruits ?? []
      guard !Task.isCancelled, api.isActive else { return }
      let loaded = Loaded(
        chats: chats, agents: helpers, helpers: FamilyHelpers.build(agents: helpers, recruits: shelf),
        colours: FamilyColours.of(family), viewer: api.userID)
      phase = .loaded(loaded)
      async let faces: Void = readPictures(loaded)
      await readLines(loaded)
      await faces
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("chat.error"))
    }
  }

  /// The pictures of the people the rows draw.
  @MainActor private func readPictures(_ loaded: Loaded) async {
    let people = Set(loaded.chats.flatMap { $0.people.prefix(2).map(\.id) }).subtracting(pictures.keys)
    await withTaskGroup(of: (String, Image?).self) { group in
      for person in people { group.addTask { (person, await FamilyPictures.read(api, user: person)) } }
      for await (person, picture) in group { if let picture { pictures[person] = picture } }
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

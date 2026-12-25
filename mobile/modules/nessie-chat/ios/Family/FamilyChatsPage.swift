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
  /// The address open beside this list, when it stands in the iPad's list column.
  var current: String?
  @Environment(\.nativeListColumn) private var listColumn
  @Environment(\.horizontalSizeClass) private var sizeClass
  @Environment(\.nessiePalette) private var palette
  @Environment(\.colorScheme) private var scheme
  @Environment(\.displayScale) private var scale

  /// The screen beside the list column has no list of its own to show: it opens the family chat,
  /// as the web does (`FamilyChatPage.tsx`).
  private var picksOne: Bool {
    !listColumn && sizeClass == .regular && UIDevice.current.userInterfaceIdiom == .pad
  }

  private struct Loaded {
    let chats: [FamilyChat]
    let agents: [ChatValue]
    let viewer: String
    /// Which hired helper is which of the family's own, by agent id.
    let portraits: [String: String]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var lines: [String: String] = [:]
  /// Uploaded pictures, by the person's or helper's id.
  @State private var photos: [String: UIImage] = [:]
  @State private var revision = 0
  /// The family chat was opened over the empty screen beside: once, each time the list is shown.
  @State private var picked = false

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        if picksOne {
          NessieEmptyState(familyText("chat.title"), message: familyText("chat.pick"), icon: .message)
        } else if !loaded.chats.isEmpty {
          NessieSection {
            // The column's bar is the host's, so New chat is a row of the list there, as on the web.
            if listColumn {
              NessieListRow(familyText("chat.newChat"), leading: .icon(.plus)) { navigate(FamilyRoute.newChat) }
            }
            ForEach(loaded.chats) { chat in row(chat, loaded) }
          }
          // A group with a name: without `contain`, the name would replace every row's own.
          .accessibilityElement(children: .contain)
          .accessibilityLabel(familyText("chat.listLabel"))
        }
      })
    })
    .navigationTitle(familyText("chat.title"))
    .toolbar {
      NessieBarItems {
        NessieIconButton(.plus, label: familyText("chat.newChat"), variant: .plain, size: .compact) {
          navigate(FamilyRoute.newChat)
        }
      }
    }
    // Opening a chat reads it, so the list beside it is read again for its counts.
    .task(id: "\(revision) \(current ?? "")") { await load() }
    .onAppear { picked = false }
    // A message, a read or a new room moves the list while it is open, as it does on the web.
    .modifier(ClientsInboxLive(
      api: api, key: "family-chats", interval: 60,
      events: [
        "directory.updated", "conversation.updated", "message.deleted", "message.disclosure.changed",
        "message.new", "message.updated", "thread.read"
      ]
    ) { revision += 1 })
  }

  private func row(_ chat: FamilyChat, _ loaded: Loaded) -> some View {
    let name = FamilyChats.name(chat)
    let unread = chat.unread
    return NessieListRow(
      name, subtitle: lines[chat.id], leading: .avatar(picture(chat, name: name, loaded)),
      accessory: unread > 0 ? .badge(unread) : .chevron, isEmphasized: unread > 0, isSelected: isOpen(chat),
      titleLines: 1, subtitleLines: 1
    ) { navigate(FamilyRoute.conversation(chat.id)) }
    .accessibilityValue(unread > 0 ? familyCount("chat.unread", unread) : "")
  }

  private func isOpen(_ chat: FamilyChat) -> Bool {
    let address = FamilyRoute.conversation(chat.id)
    let path = current.map(ChatPath.pathname) ?? ""
    return path == address || path.hasPrefix(address + "/")
  }

  /// The family's mark, the helper's or Nessie's portrait, or the other person's photo; a group
  /// shows two of those in it. Without a picture, a person shows their initials and every other
  /// kind says what it is.
  private func picture(_ chat: FamilyChat, name: String, _ loaded: Loaded) -> NessieAvatar {
    let image: Image?
    switch chat.kind {
    case .family: image = FamilyArt.image("family-mark").map { Image(uiImage: $0) }
    case _ where chat.personalAssistant: image = FamilyArt.helper("nessie")
    case .helper: image = chat.helpers.first.flatMap { loaded.portraits[$0.id] }.flatMap(FamilyArt.helper)
    case .person: image = chat.people.first.flatMap { photos[$0.id] }.map { Image(uiImage: $0) }
    case .group: return groupPicture(chat, name: name, loaded)
    }
    return NessieAvatar(
      name: name, image: image, icon: icon(chat), shape: chat.kind == .person ? .circle : .tile)
  }

  private func groupPicture(_ chat: FamilyChat, name: String, _ loaded: Loaded) -> NessieAvatar {
    let faces = FamilyChatFace.of(chat)
    guard let first = faces.first else { return NessieAvatar(name: name, shape: .tile) }
    guard faces.count > 1 else { return avatar(first, loaded) }
    let pair = FamilyChatPair(
      back: avatar(first, loaded), front: avatar(faces[1], loaded), frontShape: faces[1].shape,
      ring: palette.surface)
    return NessieAvatar(
      name: name, image: pair.image(palette: palette, scheme: scheme, scale: scale), icon: .users, shape: .tile)
  }

  private func avatar(_ face: FamilyChatFace, _ loaded: Loaded) -> NessieAvatar {
    let photo = photos[face.id].map { Image(uiImage: $0) }
    return NessieAvatar(
      name: face.name, image: photo ?? (face.isPerson ? nil : loaded.portraits[face.id].flatMap(FamilyArt.helper)),
      shape: face.shape)
  }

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
      async let recruits = try? api.get("/api/v1/agents/recruits")
      let channels = try await api.get("/api/v1/messaging/channels").items
      let helpers = await agents?.items ?? []
      let chats = FamilyChats.build(
        channels: channels, users: await users?.items ?? [], agents: helpers, viewer: api.userID,
        assistantChannel: await assistant)
      guard !Task.isCancelled, api.isActive else { return }
      let hired = FamilyHelper.all(agents: helpers, recruits: await recruits?["recruits"].items ?? [])
      let portraits = Dictionary(
        hired.compactMap { helper in helper.recruitKey.map { (helper.id, $0) } },
        uniquingKeysWith: { first, _ in first })
      let loaded = Loaded(chats: chats, agents: helpers, viewer: api.userID, portraits: portraits)
      phase = .loaded(loaded)
      // Once: a live reading while it is opening must not open it a second time.
      if picksOne, !picked, let family = chats.first(where: { $0.kind == .family }) {
        picked = true
        navigate(FamilyRoute.conversation(family.id))
        return
      }
      await readPhotos(loaded)
      await readLines(loaded)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("chat.error"))
    }
  }

  /// The uploaded pictures the rows draw: the other person's, or a group's first two.
  @MainActor private func readPhotos(_ loaded: Loaded) async {
    let faces = loaded.chats.flatMap { chat -> [FamilyChatFace] in
      switch chat.kind {
      case .person: return Array(FamilyChatFace.of(chat).prefix(1))
      case .group: return FamilyChatFace.of(chat)
      default: return []
      }
    }
    for face in faces {
      guard let spec = face.picture,
        let image = await ChatAvatarStore.shared.image(api, paths: spec.paths)
      else { continue }
      guard !Task.isCancelled, api.isActive else { return }
      photos[face.id] = image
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

import SwiftUI

typealias ChatAction = (String, String) -> Void

enum ChatDestination {
  // The native router accepts precisely the channel views it owns. Settings,
  // tools and installation flows are handed to the existing application shell.
  static func owns(_ path: String) -> Bool {
    if ["/channels", "/threads", "/unread-messages"].contains(path) { return true }
    let parts = path.split(separator: "/")
    guard parts.count >= 2, parts[0] == "channels", UUID(uuidString: String(parts[1])) != nil else {
      return false
    }
    if parts.count == 2 { return true }
    if parts.count == 3 { return ["files", "info", "search"].contains(String(parts[2])) }
    guard parts.count >= 4, parts[2] == "threads", UUID(uuidString: String(parts[3])) != nil else {
      return false
    }
    return parts.count == 4
      || (parts.count == 6 && parts[4] == "replies" && UUID(uuidString: String(parts[5])) != nil)
  }
}

struct ChatWorkspace: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let action: ChatAction

  // The accepted web route is the only presented destination. UIKit supplies the
  // Back button and edge swipe; the shared ledger decides which route follows.
  private var presentation: Binding<[String]> {
    Binding(
      get: { [api.path] },
      set: { if $0.isEmpty { action("back", "") } })
  }

  var body: some View {
    if let kind = ChatNewItem(path: api.path) {
      ChatCreationSheet(api: api, kind: kind, action: action)
    } else if api.path == "/account-menu" {
      NativeChatPage(api: api, path: api.path, action: action)
    } else {
      GeometryReader { geometry in
        NavigationStack(path: presentation) {
          palette.list.navigationDestination(for: String.self) { path in
            NativeChatPage(api: api, path: path, action: action)
          }
        }
        .frame(height: max(0, geometry.size.height - palette.clearance))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(palette.surface.ignoresSafeArea(edges: .bottom))
      }
    }
  }
}
struct ChatDirectory {
  let me: ChatValue
  let channels, agents: [ChatValue]
  let assistant: ChatValue
  let mentions: ChatMentions

  func agent(for channel: ChatValue) -> ChatValue? {
    if assistant["channel"].id == channel.id { return assistant["agent"] }
    guard channel["type"].text == "dm", !channel["isGroupDm"].yes else { return nil }
    return agents.first { agent in agent["channelIds"].items.contains { $0.text == channel.id } }
  }

  func transcript(at path: String) -> (thread: String, root: String?)? {
    let parts = path.split(separator: "/").map(String.init)
    guard parts.count >= 2, parts[0] == "channels", let room = channels.first(where: { $0.id == parts[1] })
    else { return nil }
    if parts.count == 2, agent(for: room) == nil, !room["defaultThreadId"].text.isEmpty {
      return (room["defaultThreadId"].text, nil)
    }
    guard parts.count >= 4, parts[2] == "threads" else { return nil }
    return (parts[3], parts.count == 6 ? parts[5] : nil)
  }

  static func read(_ api: ChatAPI) async throws -> Self {
    async let identity = api.get("/api/auth/me")
    async let rooms = api.get("/api/channels")
    async let roster = api.get("/api/agents")
    async let personal = api.get("/api/personal-assistant")
    async let directory = try? api.get("/api/users")
    let (me, channels, agents, assistant) = try await (identity, rooms, roster, personal)
    let people = await directory?.items ?? []
    try Task.checkCancellation()
    guard me["user"].id == api.userID, me["context"]["teamId"].text == api.teamID else {
      throw ChatFailure(message: L("Your team changed. Reopen Channels."))
    }
    var availableAgents = agents.items
    let agent = assistant["agent"]
    if !agent.id.isEmpty && !availableAgents.contains(where: { $0.id == agent.id }) { availableAgents.append(agent) }
    return Self(me: me, channels: channels.items, agents: availableAgents, assistant: assistant,
      mentions: ChatMentions(people: people, agents: availableAgents))
  }
}

struct NativeChatPage: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let path: String
  let action: ChatAction
  @State private var directory: ChatDirectory?
  @State private var updatedMe: ChatValue?
  private var me: ChatValue { updatedMe ?? directory?.me ?? .null }
  private var channels: [ChatValue] { directory?.channels ?? [] }
  private var agents: [ChatValue] { directory?.agents ?? [] }
  private var assistant: ChatValue { directory?.assistant ?? .null }
  @State private var account = false
  @State private var width: CGFloat = 0
  @State private var confirmWebHandoff = false
  @State private var accountExit: (id: String, value: String)?
  @State private var problem: String?
  @State private var loadedOwner: String?
  @State private var favorites: [ChatValue] = []
  init(api: ChatAPI, path: String, action: @escaping ChatAction) {
    self.api = api
    self.path = path
    self.action = action
    _directory = State(initialValue: api.preparedDirectory)
    _problem = State(initialValue: api.preparationProblem)
    _loadedOwner = State(initialValue: api.preparedDirectory != nil || api.preparationProblem != nil ? api.owner : nil)
  }
  private var parts: [String] { path.split(separator: "/").map(String.init) }
  private var channel: ChatValue? { parts.count >= 2 ? channels.first { $0.id == parts[1] } : nil }
  private var roomAgent: ChatValue? { channel.flatMap { directory?.agent(for: $0) } }
  private var thread: String { parts.count > 3 ? parts[3] : channel?["defaultThreadId"].text ?? "" }
  private var root: String? { parts.count > 5 ? parts[5] : nil }
  private func go(_ path: String) { action("navigate", path) }
  private func openInWeb() {
    if let channel, parts.count != 3 {
      let draftThread = roomAgent != nil && parts.count == 2 ? nil : thread
      if api.drafts.hasDraft(channel: channel.id, thread: draftThread, replyRoot: root) {
        confirmWebHandoff = true
        return
      }
    }
    action("present-web", "")
  }
  private var title: String {
    if path == "/threads" { return L("Threads") }
    if path == "/unread-messages" { return L("Unread messages") }
    if root != nil { return L("Thread") }
    if parts.count == 3 {
      return L(
        parts[2] == "files"
          ? "Files" : (parts[2] == "info" ? "Channel information" : "Search messages"))
    }
    return roomAgent?.label ?? channel?.label ?? L("Messages")
  }
  @MainActor private func load() async {
    do {
      directory = try await api.preparePage()
      updatedMe = nil
      loadedOwner = api.owner
      problem = nil
      favorites = (try? await api.get("/api/favorites"))?.items ?? []
    } catch where !Task.isCancelled && api.isActive { problem = error.localizedDescription } catch {}
  }
  private var starred: [ChatValue] { me["user"]["preferences"]["starred"].items }
  /// What starring this conversation stars, as the Channels menu lists it: the person of a DM,
  /// the agent of an agent's room, otherwise the room itself.
  private var starTarget: (type: String, id: String)? {
    guard let channel else { return nil }
    let person = channel["dmUserId"].text
    if channel["type"].text == "dm", !person.isEmpty, channel["systemChannelType"].text.isEmpty {
      return ("user", person)
    }
    if let agent = roomAgent, !agent.id.isEmpty, channel["type"].text == "dm" { return ("agent", agent.id) }
    return ("channel", channel.id)
  }
  private func isStarred(_ target: (type: String, id: String)) -> Bool {
    starred.contains { $0["type"].text == target.type && $0.id == target.id }
      || favorites.contains { $0["targetType"].text == target.type && $0["targetId"].text == target.id }
      || (target.type != "channel" && channel.map { room in starred.contains { $0.id == room.id } } == true)
  }
  /// Favourites, as the web stars them; an older preference entry for the same item is cleared on unstar.
  private func toggleStar() {
    guard let target = starTarget else { return }
    let on = !isStarred(target)
    Task {
      do {
        let roomID = channel?.id ?? ""
        let inPreferences = starred.contains { ($0["type"].text == target.type && $0.id == target.id) || $0.id == roomID }
        if !on && inPreferences {
          let kept = starred.filter { !(($0["type"].text == target.type && $0.id == target.id) || $0.id == roomID) }
            .map { ["type": $0["type"].text, "id": $0.id] }
          updatedMe = try await api.get("/api/auth/me/preferences", "PATCH", ["starred": kept])
        }
        _ = try? await api.page("/api/favorites/" + target.type + "/" + target.id, on ? "PUT" : "DELETE")
        favorites = (try? await api.get("/api/favorites"))?.items ?? favorites
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    Group {
      if path == "/account-menu" {
        Color.clear.onAppear { account = true }
      } else {
        Group {
          Group {
            if let problem {
              VStack {
                Text(problem)
                Button(L("Try again")) { Task { await load() } }
              }
            } else if let directory, path == "/threads" || path == "/unread-messages" {
              ChatInbox(
                api: api, channels: channels, agents: agents, mentions: directory.mentions,
                unreadMessages: path == "/unread-messages", navigate: go)
            } else if let channel, parts.count == 3 {
              ChannelDetails(api: api, channel: channel, section: parts[2], navigate: go)
            } else if let channel, let agent = roomAgent, parts.count == 2 {
              AgentChatHome(api: api, channel: channel, agent: agent, navigate: go)
            } else if let directory, let channel, !thread.isEmpty {
              ChatConversation(
                api: api, channel: channel, thread: thread, root: root, agents: agents,
                mentions: directory.mentions, navigate: go
              )
            } else if directory == nil {
              ProgressView()
            } else {
              Text(L("Conversation unavailable"))
            }
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .foregroundStyle(palette.text)
          .tint(palette.link)
          .background(palette.surface)
          .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
          .toolbarBackground(palette.rail, for: .navigationBar)
          .toolbarBackground(.visible, for: .navigationBar)
          .toolbarColorScheme(palette.railScheme, for: .navigationBar)
          .toolbar {
            ToolbarItem(placement: .topBarLeading) {
              let team = api.teams.first { $0["id"].text == api.teamID }
              ChannelsTeamButton(name: team?["label"].text ?? "", photo: team?["image"].text ?? "",
                labelWidth: width - 316) { action("team-picker", "") }
            }
            if let target = starTarget {
              ToolbarItem(placement: .navigationBarTrailing) {
                let on = isStarred(target)
                Button(action: toggleStar) {
                  Image(systemName: on ? "star.fill" : "star").foregroundStyle(palette.railInk)
                }
                .accessibilityLabel(L(on ? "Remove from Starred" : "Add to Starred"))
                .accessibilityIdentifier("nessie.native.chat.star")
              }
            }
            ToolbarItem(placement: .navigationBarTrailing) {
              Menu {
                if let channel {
                  Button(L("Search messages")) { go("/channels/" + channel.id + "/search") }
                  if assistant["channel"].id != channel.id && channel["scope"].text != "clients" {
                    Button(L("Channel information")) {
                      let room = "/channels/" + channel.id
                      go(room + (parts.count >= 4 && parts[2] == "threads" ? "/threads/" + thread : "") + "/info")
                    }
                  }
                }
                Button(L("Open in web"), action: openInWeb)
              } label: {
                Image(systemName: "ellipsis.circle").foregroundStyle(palette.railInk)
                  .accessibilityLabel(L("More actions"))
              }
            }
          }
        }
        .environment(\.colorScheme, palette.contentScheme)
        .tint(palette.railInk)
        .accessibilityIdentifier("nessie.native.chat")
        .task(id: api.owner) { if loadedOwner != api.owner { await load() } }
      }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    .alert(L("Open in web"), isPresented: $confirmWebHandoff) {
      Button(L("Open in web")) { action("present-web", "") }
      Button(L("Cancel"), role: .cancel) {}
    } message: {
      Text(L("Your draft stays in the app."))
    }
    .sheet(
      isPresented: $account,
      onDismiss: {
        if let exit = accountExit {
          accountExit = nil
          action(exit.id, exit.value)
        } else if path == "/account-menu" {
          action("close", "")
        }
      }
    ) {
      ChatAccountMenu(
        api: api,
        action: { id, value in
          // Finish UIKit's sheet dismissal before replacing its presenting screen.
          if id == "navigate" || id == "present-account-web" {
            accountExit = (id, value)
          } else {
            action(id, value)
          }
        },
        close: { account = false })
    }
    .tint(palette.link)
  }
}

private struct InboxRow: Identifiable {
  let id: String
  let item: ChatValue
}

struct ChatInbox: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channels: [ChatValue]
  let agents: [ChatValue]
  let mentions: ChatMentions
  let unreadMessages: Bool
  let navigate: (String) -> Void
  @State private var items: [ChatValue] = []
  @State private var unread = false
  @State private var problem: String?
  @State private var cursor: String?
  @State private var loaded = false
  @State private var loadingMore = false
  @State private var markingRead: Set<String> = []

  @MainActor private func load(_ append: Bool = false) async {
    guard !append || (!loadingMore && cursor != nil) else { return }
    if append { loadingMore = true }
    defer { if append { loadingMore = false } }
    let unreadFilter = unread
    var target = URLComponents()
    target.path = unreadMessages ? "/api/channels/unread" : "/api/threads/activity"
    var query: [URLQueryItem] = unreadFilter ? [.init(name: "unread", value: "true")] : []
    if append, let cursor { query.append(.init(name: "cursor", value: cursor)) }
    if !query.isEmpty { target.queryItems = query }
    guard let path = target.string else { return }
    do {
      let result = try await api.get(path)
      try Task.checkCancellation()
      guard unreadFilter == unread else { return }
      var seen = Set<String>()
      items = ((append ? items : []) + result["items"].items).filter {
        seen.insert(rowID($0)).inserted
      }
      cursor = result["hasMore"].yes && !result["nextCursor"].text.isEmpty
        ? result["nextCursor"].text : nil
      problem = nil
      loaded = true
    } catch  where !Task.isCancelled && unreadFilter == unread {
      problem = error.localizedDescription
    } catch {}
  }

  private func rowID(_ item: ChatValue) -> String {
    unreadMessages ? item["channelId"].text : item["rootMessageId"].text
  }

  private func markRead(_ item: ChatValue) {
    let root = item["rootMessageId"].text
    guard markingRead.insert(root).inserted else { return }
    Task {
      defer { markingRead.remove(root) }
      do {
        try await api.get("/api/threads/" + item["threadId"].text + "/read", "POST", [
          "rootMessageId": root, "lastReadMessageId": item["latestReply"].id,
        ])
        await load()
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    List {
      ForEach(ActivityListSlot.allCases, id: \.self) { slot in
        switch slot {
        case .filter:
          if !unreadMessages { Toggle(L("Only unread replies"), isOn: $unread) }
        case .list:
          ForEach(ActivityBodySlot.allCases, id: \.self) { part in
            switch part {
            case .status:
              if let problem {
                Button(problem + " · " + L("Try again")) { Task { await load() } }
              } else if !loaded {
                ProgressView()
              } else if items.isEmpty {
                Text(L(unreadMessages ? "No unread messages" : "No thread activity yet"))
                  .foregroundStyle(palette.textMuted)
              }
            case .items:
              ForEach(items.map { InboxRow(id: rowID($0), item: $0) }) { row in
                let item = row.item
                if unreadMessages {
                  UnreadMessageRow(item: item) { navigate(item["href"].text) }
                } else {
                  let conversation = "/channels/" + item["channelId"].text + "/threads/" + item["threadId"].text
                  let replies = conversation + "/replies/" + item["rootMessageId"].text
                  let title = item["threadTitle"].text
                  let channel = channels.first { $0.id == item["channelId"].text }
                  let channelLabel = (channel?["type"].text == "standard" ? "#" : "") + item["channelLabel"].text
                  VStack(alignment: .leading, spacing: 8) {
                    Button {
                      navigate(title.isEmpty ? replies : conversation)
                    } label: {
                      VStack(alignment: .leading, spacing: 4) {
                        Text(title.isEmpty ? channelLabel : title).font(.headline)
                        if !title.isEmpty {
                          Text(channelLabel).font(.caption).foregroundStyle(palette.textMuted)
                        }
                      }
                    }
                    HStack {
                      Button(repliesLabel(item["replyCount"].count)) { navigate(replies) }
                      Spacer()
                      if item["unread"].yes {
                        Button(L("Mark read")) { markRead(item) }
                          .disabled(markingRead.contains(item["rootMessageId"].text))
                      }
                    }.font(.footnote)
                    if let channel {
                      ChatConversation(
                        api: api, channel: channel, thread: item["threadId"].text,
                        root: item["rootMessageId"].text,
                        agents: agents, mentions: mentions, navigate: navigate, inline: true)
                    } else {
                      ChatMarkdown(text: item["root"]["content"].text)
                      ChatMarkdown(text: item["latestReply"]["content"].text)
                    }
                  }.buttonStyle(.borderless)
                }
              }
            }
          }
        case .pagination:
          if cursor != nil {
            Button(L("Load more")) { Task { await load(true) } }.disabled(loadingMore)
          }
        }
      }.listRowBackground(palette.surface)
    }
    .listStyle(.plain)
    .listRowSeparatorTint(palette.divider)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .task(id: [api.owner, String(unread)]) { await load() }.refreshable { await load() }
  }
}

struct AgentChatHome: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let agent: ChatValue
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var cursor: String?
  @State private var listError: String?
  @State private var loading = false
  @State private var loaded = false
  @State private var sendError: String?
  @Bindable private var composerDraft: ChatComposerDraft

  init(api: ChatAPI, channel: ChatValue, agent: ChatValue, navigate: @escaping (String) -> Void) {
    self.api = api
    self.channel = channel
    self.agent = agent
    self.navigate = navigate
    composerDraft = api.drafts.composer(channel: channel.id)
  }

  private func open(_ id: String) { navigate("/channels/" + channel.id + "/threads/" + id) }

  @MainActor private func load(_ append: Bool = false) async {
    guard !loading, !append || cursor != nil else { return }
    loading = true
    defer { loading = false }
    var target = URLComponents()
    target.path = "/api/agents/" + agent.id + "/conversations"
    var query = [URLQueryItem(name: "channelId", value: channel.id)]
    if append, let cursor { query.append(.init(name: "cursor", value: cursor)) }
    target.queryItems = query
    guard let path = target.string else { return }
    do {
      let page = try await api.page(path)
      try Task.checkCancellation()
      var seen = Set<String>()
      rows = ((append ? rows : []) + page["data"].items).filter { seen.insert($0.id).inserted }
      let meta = page["meta"]
      cursor = meta["hasMore"].yes && !meta["nextCursor"].text.isEmpty ? meta["nextCursor"].text : nil
      loaded = true
      listError = nil
    } catch  where !Task.isCancelled { listError = error.localizedDescription } catch {}
  }

  var body: some View {
    List {
      Section(L("Conversations")) {
        ForEach(rows, id: \.id) { row in
          ConversationSummaryRow(item: row) { open(row.id) }
        }
        if let listError {
          Button(listError + " · " + L("Try again")) { Task { await load(cursor != nil) } }
            .disabled(loading)
        } else if loading {
          ProgressView()
        } else if cursor != nil {
          Button(L("Load more")) { Task { await load(true) } }
        } else if loaded && rows.isEmpty {
          Text(L("No conversations yet")).foregroundStyle(palette.textMuted)
        }
      }.listRowBackground(palette.surface)
    }
    .listStyle(.plain)
    .listRowSeparatorTint(palette.divider)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .safeAreaInset(edge: .top, spacing: 0) {
      if let choices = api.sections, !choices.controls.isEmpty {
        ChatSectionsPicker(choices: choices) { navigate("/channels/" + channel.id + "?tab=files") }
          .background(palette.controlSurface)
      }
    }.safeAreaInset(edge: .bottom) {
      VStack(alignment: .leading, spacing: 6) {
        if let sendError { Text(sendError).font(.caption).foregroundStyle(palette.danger) }
        HStack {
          TextField(L("Start a conversation"), text: $composerDraft.text, axis: .vertical)
            .textFieldStyle(.roundedBorder).disabled(composerDraft.sending)
          Button {
            guard !composerDraft.sending else { return }
            composerDraft.sending = true
            sendError = nil
            let text = composerDraft.text
            let key = composerDraft.messageKey
            Task {
              defer { composerDraft.sending = false }
              do {
                let r = try await api.get(
                  "/api/agents/" + agent.id + "/conversations", "POST",
                  ["channelId": channel.id, "message": text, "clientMessageId": key.uuidString])
                if composerDraft.messageKey == key { composerDraft.clear() }
                open(r["conversation"].id)
              } catch { sendError = error.localizedDescription }
            }
          } label: {
            Image(systemName: "arrow.up.circle.fill").font(.title)
          }.disabled(
            composerDraft.sending
              || composerDraft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          )
          .accessibilityLabel(L("Send message"))
        }
      }.padding(.horizontal).padding(.vertical, 8).background(palette.controlSurface)
    }.task(id: api.owner) { await load() }.refreshable { await load() }
  }
}
enum ChatNewItem: String, Identifiable {
  case project, channel, message
  var id: String { rawValue }
  var cancelAction: String { self == .message ? "back" : "close" }
  init?(path: String) {
    switch path {
    case "/channels/new": self = .message
    case "/compose/channel": self = .channel
    case "/compose/project": self = .project
    default: return nil
    }
  }
}

private struct ChatCreationSheet: View {
  let api: ChatAPI
  let kind: ChatNewItem
  let action: ChatAction
  @State private var presented = false
  @State private var destination: String?
  var body: some View {
    Color.clear.onAppear { presented = true }.sheet(
      isPresented: $presented,
      onDismiss: {
        if let destination { action("navigate", destination) }
        else { action(kind.cancelAction, "") }
      }
    ) {
      ChatCreate(api: api, kind: kind, cancel: { presented = false }) { path in
        destination = path
        presented = false
      }
    }
  }
}

struct ChatCreate: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let kind: ChatNewItem
  @State private var agents: [ChatValue] = []
  @State private var projects: [ChatValue] = []
  let cancel: () -> Void
  let open: (String) -> Void
  @State private var people: [ChatValue] = []
  @State private var selectedPeople: Set<String> = []
  @State private var selectedAgents: Set<String> = []
  @State private var name = ""
  @State private var query = ""
  @State private var project = ""
  @State private var visibility = "public"
  @State private var busy = false
  @State private var problem: String?
  private var title: String {
    L(kind == .message ? "New message" : (kind == .project ? "New project" : "New channel"))
  }
  private func choose(_ row: ChatValue, _ set: Binding<Set<String>>) -> some View {
    Button {
      if set.wrappedValue.contains(row.id) {
        set.wrappedValue.remove(row.id)
      } else {
        set.wrappedValue.insert(row.id)
      }
    } label: {
      HStack {
        Text(row.label)
        Spacer()
        if set.wrappedValue.contains(row.id) {
          Image(systemName: "checkmark").foregroundStyle(palette.link)
        }
      }
    }
  }
  private func create() {
    busy = true
    Task {
      defer { busy = false }
      do {
        if kind == .message {
          let c = try await api.get(
            "/api/channels/conversations", "POST",
            ["agentIds": Array(selectedAgents), "userIds": Array(selectedPeople)])
          open("/channels/" + c.id)
        } else if kind == .channel {
          var body = ["label": name, "teamId": api.teamID, "visibility": visibility]
          if project.isEmpty { body["scope"] = "standalone" } else { body["projectId"] = project }
          let c = try await api.get("/api/channels", "POST", body)
          open("/channels/" + c.id)
        } else {
          let p = try await api.get(
            "/api/projects", "POST", ["name": name, "teamId": api.teamID, "visibility": visibility])
          open("/projects/" + p.id)
        }
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    NavigationStack {
      Form {
        if kind == .message {
          TextField(L("Search people and agents"), text: $query).listRowBackground(palette.surface)
          Section(L("People")) {
            ForEach(
              people.filter { query.isEmpty || $0.label.localizedCaseInsensitiveContains(query) },
              id: \.id
            ) { choose($0, $selectedPeople) }
          }.listRowBackground(palette.surface)
          Section(L("Agents")) {
            ForEach(
              agents.filter { query.isEmpty || $0.label.localizedCaseInsensitiveContains(query) },
              id: \.id
            ) { choose($0, $selectedAgents) }
          }.listRowBackground(palette.surface)
        } else {
          TextField(L("Name"), text: $name).listRowBackground(palette.surface)
          if kind == .channel {
            Picker(L("Project"), selection: $project) {
              Text(L("Shared Channels")).tag("")
              ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
            }.listRowBackground(palette.surface)
          }
          Picker(L("Visibility"), selection: $visibility) {
            Text(L("Public")).tag("public")
            Text(L("Protected")).tag("protected")
            if kind == .channel { Text(L("Private")).tag("private") }
          }.listRowBackground(palette.surface)
        }
        if let problem {
          Text(problem).foregroundStyle(palette.danger).listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden)
      .background { palette.groupedSurface }
      .foregroundStyle(palette.text)
      .listRowSeparatorTint(palette.divider)
      .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(L("Cancel"), action: cancel) }
        ToolbarItem(placement: .confirmationAction) {
          Button(L(kind == .message ? "Open" : "Create"), action: create)
            .disabled(
              busy
                || (kind == .message
                  ? selectedPeople.isEmpty && selectedAgents.isEmpty
                  : name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            )
        }
      }.task {
        if kind == .message {
          do {
            async let users = api.get("/api/users")
            async let roster = api.get("/api/agents")
            (people, agents) = try await (users.items, roster.items)
          } catch {
            problem = error.localizedDescription
          }
        } else if kind == .channel {
          do { projects = try await api.get("/api/projects/directory").items } catch {
            problem = error.localizedDescription
          }
        }
      }
    }
    .environment(\.colorScheme, palette.contentScheme)
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }
}

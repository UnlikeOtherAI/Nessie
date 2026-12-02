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
            guard ChatSecretScan.detect(composerDraft.text).isEmpty else {
              sendError = L("Nessie detected a credential")
              return
            }
            composerDraft.sending = true
            sendError = nil
            let text = composerDraft.text
            let key = composerDraft.beginConversation()
            Task {
              defer { composerDraft.sending = false }
              do {
                let r = try await api.get(
                  "/api/agents/" + agent.id + "/conversations", "POST",
                  ["channelId": channel.id, "message": text, "clientMessageId": key.uuidString])
                if composerDraft.conversationKey == key { composerDraft.clear() }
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
        NativeChatStatusInk.refresh?()
        if let destination { action("navigate", destination) }
        else { action(kind.cancelAction, "") }
      }
    ) {
      ChatCreate(api: api, kind: kind, cancel: { presented = false }) { path in
        destination = path
        presented = false
      }
      .background(NativeChatStatusInkObserver())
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

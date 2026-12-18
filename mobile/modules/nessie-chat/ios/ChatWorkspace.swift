import SwiftUI

typealias ChatAction = (String, String) -> Void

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
    Group {
      if let kind = ChatNewItem(path: api.path) {
        ChatCreationSheet(api: api, kind: kind, action: action)
      } else if api.path == "/account-menu" {
        NativeChatPage(api: api, path: api.path, action: action)
      } else {
        GeometryReader { geometry in
          NavigationStack(path: presentation) {
            palette.list.navigationDestination(for: String.self) { path in
              if ClientsRoute(path: path) != nil {
                ClientsPage(api: api, path: path, action: action)
              } else if DevRoute(path: path) != nil {
                DevPage(api: api, path: path, action: action)
              } else {
                NativeChatPage(api: api, path: path, action: action)
              }
            }
          }
          .frame(height: max(0, geometry.size.height - palette.clearance))
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
          .background { palette.surface.ignoresSafeArea(edges: .bottom) }
        }
      }
    }
    .environment(\.chatAPI, api)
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
    return agents.first { $0.servesChannel(channel.id) }
  }

  func transcript(at path: String) -> (thread: String, root: String?)? {
    let parts = ChatPath.parts(path)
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
    async let rooms = api.get("/api/v1/messaging/channels")
    async let roster = api.get("/api/v1/agents?scope=all")
    async let personal = api.get("/api/v1/messaging/personal-assistant")
    async let directory = try? api.get("/api/v1/identity/users")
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
  let channelID: String?
  let navigate: (String) -> Void
  @State private var items: [ChatValue] = []
  @State private var unread = false
  @State private var problem: String?
  @State private var cursor: String?
  @State private var loaded = false
  @State private var loadingMore = false
  @State private var markingRead: Set<String> = []
  @State private var markingAllRead = false

  @MainActor private func load(_ append: Bool = false) async {
    guard !append || (!loadingMore && cursor != nil) else { return }
    if append { loadingMore = true }
    defer { if append { loadingMore = false } }
    let unreadFilter = unread
    let filterChannel = channelID
    var target = URLComponents()
    target.path = unreadMessages ? "/api/v1/messaging/channels/unread" : "/api/v1/messaging/threads/activity"
    var query: [URLQueryItem] = []
    if unreadMessages, let filterChannel { query.append(.init(name: "channelId", value: filterChannel)) }
    if !unreadMessages, unreadFilter { query.append(.init(name: "unread", value: "true")) }
    if append, let cursor { query.append(.init(name: "cursor", value: cursor)) }
    if !query.isEmpty { target.queryItems = query }
    guard let path = target.string else { return }
    do {
      let result = try await api.get(path)
      try Task.checkCancellation()
      guard unreadFilter == unread && filterChannel == channelID else { return }
      var seen = Set<String>()
      items = ((append ? items : []) + result["items"].items).filter {
        seen.insert(rowID($0)).inserted
      }
      cursor = result["hasMore"].yes && !result["nextCursor"].text.isEmpty
        ? result["nextCursor"].text : nil
      problem = nil
      loaded = true
    } catch where !Task.isCancelled && unreadFilter == unread && filterChannel == channelID {
      problem = error.localizedDescription
    } catch {}
  }

  private func rowID(_ item: ChatValue) -> String {
    if unreadMessages {
      return channelID != nil ? item["href"].text : item["channelId"].text
    }
    return item["rootMessageId"].text
  }

  private func markUnreadItemRead(_ item: ChatValue) {
    let key = rowID(item)
    guard markingRead.insert(key).inserted else { return }
    Task {
      defer { markingRead.remove(key) }
      do {
        var body: [String: Any] = ["channelIds": [item["channelId"].text]]
        let thread = item["threadId"].text
        if !thread.isEmpty { body["threadId"] = thread }
        _ = try await api.page("/api/v1/messaging/channels/unread/read", "POST", body)
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch { problem = error.localizedDescription }
    }
  }

  private func markAllUnreadRead() {
    guard !markingAllRead else { return }
    markingAllRead = true
    Task {
      defer { markingAllRead = false }
      do {
        let body: [String: Any] = channelID.map { ["channelIds": [$0]] } ?? [:]
        _ = try await api.page("/api/v1/messaging/channels/unread/read", "POST", body)
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch { problem = error.localizedDescription }
    }
  }

  private func markRead(_ item: ChatValue) {
    let root = item["rootMessageId"].text
    guard markingRead.insert(root).inserted else { return }
    Task {
      defer { markingRead.remove(root) }
      do {
        try await api.get("/api/v1/messaging/threads/" + item["threadId"].text + "/read", "POST", [
          "rootMessageId": root, "lastReadMessageId": item["latestReply"].id,
        ])
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    List {
      ForEach(ActivityListSlot.allCases, id: \.self) { slot in
        switch slot {
        case .filter:
          if !unreadMessages {
            Toggle(L("Only unread replies"), isOn: $unread)
          } else if !items.isEmpty {
            HStack {
              Spacer()
              Button(L("Mark all as read")) { markAllUnreadRead() }
                .font(.subheadline.weight(.medium))
                .disabled(markingAllRead)
            }
          }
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
                    .swipeActions(edge: .trailing) {
                      Button(L("Mark read")) { markUnreadItemRead(item) }.tint(palette.link)
                    }
                    .contextMenu {
                      Button(L("Mark read"), systemImage: "checkmark.circle") { markUnreadItemRead(item) }
                    }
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
    .task(id: [api.owner, channelID ?? "", String(unread)]) { await load() }.refreshable { await load() }
  }
}

/// Bound agents' conversation list opened from `/channels/:id/tools/conversations`, reusing `AgentChatHome`.
struct RoomConversationsToolView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let boundAgents: [ChatValue]
  let agents: [ChatValue]
  let mentions: ChatMentions
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void
  @State private var selectedAgentID = ""

  private var selectedAgent: ChatValue? {
    boundAgents.first { $0.id == selectedAgentID } ?? boundAgents.first
  }

  var body: some View {
    VStack(spacing: 0) {
      if boundAgents.count > 1 {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(boundAgents, id: \.id) { agent in
              let active = selectedAgent?.id == agent.id
              Button {
                selectedAgentID = agent.id
              } label: {
                HStack(spacing: 6) {
                  ChatAuthorAvatar(
                    api: api, identity: .agent(agent, name: agent.label, viewerID: api.userID), size: 22)
                  Text(agent.label).font(.subheadline.weight(active ? .semibold : .regular))
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(active ? palette.selection : palette.surface, in: Capsule())
              }
              .buttonStyle(.plain)
              .foregroundStyle(active ? palette.text : palette.textMuted)
            }
          }.padding(.horizontal, 12).padding(.vertical, 8)
        }
        .background(palette.controlSurface)
        Divider().overlay(palette.divider)
      }
      if let agent = selectedAgent {
        AgentChatHome(
          api: api,
          channel: channel,
          agent: agent,
          agents: agents,
          mentions: mentions,
          navigate: navigate,
          onChannelUpdated: onChannelUpdated
        )
        .id(agent.id)
      } else {
        ContentUnavailableView(
          L("No agents are bound to this channel yet."),
          systemImage: "bubble.left.and.bubble.right"
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.surface)
      }
    }
    .onAppear {
      if selectedAgentID.isEmpty, let first = boundAgents.first { selectedAgentID = first.id }
    }
  }
}

struct AgentChatHome: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let agent: ChatValue
  let agents: [ChatValue]
  let mentions: ChatMentions
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void

  @State private var rows: [ChatValue] = []
  @State private var cursor: String?
  @State private var listError: String?
  @State private var loading = false
  @State private var loaded = false
  @State private var search = ""
  @State private var loadedQuery = ""
  @State private var suggestions: [String] = []
  @State private var starting = false
  @State private var startError: String?
  @State private var markingRead: Set<String> = []
  @State private var startWithLatest: Bool?
  @State private var updatingStartChoice = false
  @State private var startChoiceError: String?
  @State private var ticketsOpen = false
  @State private var documentsOpen = false

  private var trimmedQuery: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var displayAgentName: String {
    agent["agentKind"].text == "personal_assistant" ? L("Personal Assistant") : agent.label
  }
  private var mainRows: [ChatValue] {
    rows.filter { $0["ticket"] == .null && $0["document"] == .null }
  }
  private var ticketRows: [ChatValue] {
    rows.filter { $0["ticket"] != .null }
  }
  private var documentRows: [ChatValue] {
    rows.filter { $0["document"] != .null }
  }

  private func open(_ id: String) { navigate("/channels/" + channel.id + "/threads/" + id) }

  private func startThread(message: String? = nil, clientMessageId: String? = nil) async throws -> String {
    var body: [String: Any] = ["channelId": channel.id]
    if let message { body["message"] = message }
    if let clientMessageId { body["clientMessageId"] = clientMessageId }
    let r = try await api.get("/api/v1/agents/" + agent.id + "/conversations", "POST", body)
    guard UUID(uuidString: r["conversation"].id) != nil else {
      throw ChatFailure(message: L("Could not start a conversation. Please try again."))
    }
    return r["conversation"].id
  }

  @MainActor private func startEmptyConversation() {
    guard !starting else { return }
    starting = true
    startError = nil
    Task {
      defer { starting = false }
      do {
        open(try await startThread())
      } catch {
        startError = (error as? ChatFailure)?.message ?? L("Could not start a conversation. Please try again.")
      }
    }
  }

  @MainActor private func askStarter(_ question: String) {
    guard !starting else { return }
    guard ChatSecretScan.detect(question).isEmpty else {
      startError = L("Nessie detected a credential")
      return
    }
    starting = true
    startError = nil
    Task {
      defer { starting = false }
      do {
        open(try await startThread(message: question, clientMessageId: UUID().uuidString))
      } catch {
        startError = (error as? ChatFailure)?.message ?? L("Could not start a conversation. Please try again.")
      }
    }
  }

  @MainActor private func loadSuggestions() async {
    guard rows.isEmpty,
      let result = try? await api.get(
        "/api/v1/agents/" + agent.id + "/conversation-suggestions?channelId=" + channel.id),
      !Task.isCancelled
    else { return }
    let items = result["questions"].items.map(\.text).filter { !$0.isEmpty }
    if items.count == 3 { suggestions = items }
  }

  @MainActor private func markRead(_ row: ChatValue) {
    guard markingRead.insert(row.id).inserted else { return }
    Task {
      defer { markingRead.remove(row.id) }
      do {
        _ = try await api.page("/api/v1/messaging/channels/unread/read", "POST", [
          "channelIds": [channel.id], "threadId": row.id,
        ])
        await load(resetQuery: true)
      } catch {
        listError = error.localizedDescription
      }
    }
  }

  @MainActor private func toggleStartWithLatest(_ next: Bool) {
    guard !updatingStartChoice else { return }
    updatingStartChoice = true
    startChoiceError = nil
    let previous = startWithLatest
    startWithLatest = next
    Task {
      defer { updatingStartChoice = false }
      do {
        let updated = try await api.get(
          "/api/v1/agents/channels/" + channel.id + "/conversation-start", "PATCH",
          ["startWithLatestConversation": next])
        startWithLatest = updated["startWithLatestConversation"].yes
        if let fresh = (try? await api.get("/api/v1/messaging/channels"))?.items.first(where: { $0.id == channel.id }) {
          onChannelUpdated(fresh)
        }
      } catch {
        startWithLatest = previous
        startChoiceError = L("Couldn't save this choice. Try again.")
      }
    }
  }

  @MainActor private func load(_ append: Bool = false, resetQuery: Bool = false) async {
    let queryText = trimmedQuery
    if !append && !resetQuery && loading && queryText == loadedQuery { return }
    if append && (loading || cursor == nil) { return }
    loading = true
    if !append { loadedQuery = queryText }
    defer { loading = false }
    var target = URLComponents()
    target.path = "/api/v1/agents/" + agent.id + "/conversations"
    var query = [URLQueryItem(name: "channelId", value: channel.id)]
    if !queryText.isEmpty { query.append(.init(name: "q", value: queryText)) }
    if append, let cursor { query.append(.init(name: "cursor", value: cursor)) }
    target.queryItems = query
    guard let path = target.string else { return }
    do {
      let page = try await api.page(path)
      try Task.checkCancellation()
      guard queryText == trimmedQuery else { return }
      var seen = Set<String>()
      rows = ((append ? rows : []) + page["data"].items).filter { seen.insert($0.id).inserted }
      let meta = page["meta"]
      cursor = meta["hasMore"].yes && !meta["nextCursor"].text.isEmpty ? meta["nextCursor"].text : nil
      loaded = true
      listError = nil
    } catch where !Task.isCancelled && queryText == trimmedQuery {
      listError = error.localizedDescription.isEmpty ? L("Couldn’t load these conversations.") : error.localizedDescription
    } catch {}
  }

  @ViewBuilder private var controlsBar: some View {
    VStack(spacing: 8) {
      HStack(spacing: 10) {
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").font(.subheadline).foregroundStyle(palette.textMuted)
          TextField(
            L("Search conversations"), text: $search,
            prompt: Text(L("Search conversations")).foregroundColor(palette.textMuted)
          )
          .textFieldStyle(.plain).foregroundStyle(palette.text).tint(palette.link)
          .submitLabel(.search).autocorrectionDisabled()
          if !search.isEmpty {
            Button { search = "" } label: {
              Image(systemName: "xmark.circle.fill").font(.subheadline).foregroundStyle(palette.textMuted)
            }
            .buttonStyle(.plain)
          }
        }
        .padding(.horizontal, 12).frame(minHeight: 40)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

        Button(action: startEmptyConversation) {
          Label(L(starting ? "Starting…" : "New conversation"), systemImage: "square.and.pencil")
            .font(.subheadline.weight(.semibold)).foregroundStyle(palette.contentOnAccent)
            .padding(.horizontal, 12).frame(minHeight: 40)
            .background(palette.contentAccent.opacity(starting ? 0.55 : 1), in: Capsule())
        }
        .buttonStyle(.plain)
        .disabled(starting)
      }
      if let startError {
        Text(startError).font(.caption).foregroundStyle(palette.danger)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .padding(.horizontal, 16).padding(.vertical, 10)
    .background(palette.surface)
  }

  @ViewBuilder private func conversationRow(_ row: ChatValue) -> some View {
    ConversationSummaryRow(item: row) { open(row.id) }
      .listRowBackground(palette.surface)
      .swipeActions(edge: .trailing, allowsFullSwipe: true) {
        if row["unreadCount"].count > 0 {
          Button(L("Mark all as read")) { markRead(row) }
            .tint(palette.contentAccent)
        }
      }
      .contextMenu {
        if row["unreadCount"].count > 0 {
          Button { markRead(row) } label: {
            Label(L("Mark all as read"), systemImage: "checkmark.circle")
          }
        }
      }
  }

  @ViewBuilder private var starterCard: some View {
    VStack(spacing: 16) {
      VStack(spacing: 8) {
        ChatAuthorAvatar(
          api: api,
          identity: ChatIdentity.agent(agent, name: displayAgentName, viewerID: api.userID),
          size: 56
        )
        Text(String(format: L("Talk with %@"), displayAgentName))
          .font(.title3.bold()).foregroundStyle(palette.text)
        Text(L("Start a new conversation for each subject."))
          .font(.subheadline).foregroundStyle(palette.textMuted).multilineTextAlignment(.center)
      }
      .padding(.top, 12)

      VStack(alignment: .leading, spacing: 8) {
        Text(L("Try asking"))
          .font(.caption.bold()).foregroundStyle(palette.textMuted).textCase(.uppercase)
        let ideas = suggestions.count == 3 ? suggestions : [L("What can you help me with?")]
        ForEach(ideas, id: \.self) { idea in
          Button { askStarter(idea) } label: {
            HStack {
              Text(idea).font(.subheadline).foregroundStyle(palette.text)
                .multilineTextAlignment(.leading)
              Spacer(minLength: 8)
              Image(systemName: "arrow.up.right").font(.caption).foregroundStyle(palette.textMuted)
            }
            .padding(.horizontal, 14).padding(.vertical, 11).frame(maxWidth: .infinity, minHeight: 44)
            .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
          }
          .buttonStyle(.plain)
          .disabled(starting)
        }
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 8)
    .listRowBackground(palette.surface)
    .listRowSeparator(.hidden)
  }

  var body: some View {
    VStack(spacing: 0) {
      controlsBar
      Divider().overlay(palette.divider)
      List {
        if !loaded && loading && rows.isEmpty {
          HStack(spacing: 10) {
            ProgressView().tint(palette.link)
            Text(L("Loading…")).font(.subheadline).foregroundStyle(palette.textMuted)
          }
          .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
          .listRowBackground(palette.surface).listRowSeparator(.hidden)
        } else if loaded && rows.isEmpty {
          if !trimmedQuery.isEmpty {
            Text(L("No conversations match your search"))
              .font(.subheadline).foregroundStyle(palette.textMuted)
              .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
              .listRowBackground(palette.surface).listRowSeparator(.hidden)
          } else {
            starterCard
          }
        } else {
          if !mainRows.isEmpty {
            Section(L("Conversations")) {
              ForEach(mainRows, id: \.id) { conversationRow($0) }
            }
          }
          if !ticketRows.isEmpty {
            Section {
              DisclosureGroup(isExpanded: $ticketsOpen) {
                ForEach(ticketRows, id: \.id) { conversationRow($0) }
              } label: {
                HStack {
                  Text(L("Tickets")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
                  Spacer()
                  Text(verbatim: "\(ticketRows.count)\(cursor != nil ? "+" : "")")
                    .font(.caption.monospacedDigit()).foregroundStyle(palette.textMuted)
                }
              }.tint(palette.textMuted)
            }.listRowBackground(palette.surface)
          }
          if !documentRows.isEmpty {
            Section {
              DisclosureGroup(isExpanded: $documentsOpen) {
                ForEach(documentRows, id: \.id) { conversationRow($0) }
              } label: {
                HStack {
                  Text(L("Documents")).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
                  Spacer()
                  Text(verbatim: "\(documentRows.count)\(cursor != nil ? "+" : "")")
                    .font(.caption.monospacedDigit()).foregroundStyle(palette.textMuted)
                }
              }.tint(palette.textMuted)
            }.listRowBackground(palette.surface)
          }
        }

        if let listError {
          Button(listError + " · " + L("Try again")) { Task { await load(cursor != nil, resetQuery: true) } }
            .foregroundStyle(palette.danger).disabled(loading).listRowBackground(palette.surface)
        } else if cursor != nil {
          Button { Task { await load(true) } } label: {
            HStack {
              Text(L(loading ? "Loading…" : "Load more"))
              if loading { ProgressView().controlSize(.small).tint(palette.link) }
            }
          }
          .disabled(loading)
          .listRowBackground(palette.surface)
        }

        if !rows.isEmpty && trimmedQuery.isEmpty {
          Section {
            VStack(alignment: .leading, spacing: 4) {
              Toggle(
                L("Start with the latest conversation"),
                isOn: Binding(
                  get: { startWithLatest ?? channel["startWithLatestConversation"].yes },
                  set: { toggleStartWithLatest($0) }
                )
              )
              .font(.subheadline).foregroundStyle(palette.text).tint(palette.contentAccent)
              .disabled(updatingStartChoice)
              if let startChoiceError {
                Text(startChoiceError).font(.caption).foregroundStyle(palette.danger)
              }
            }
            .listRowBackground(palette.surface)
            .listRowSeparator(.hidden)
          }
        }
      }
      .listStyle(.plain)
      .listRowSeparatorTint(palette.divider)
      .scrollContentBackground(.hidden)
      .scrollDismissesKeyboard(.interactively)
      .background(palette.surface)
      .refreshable {
        await load(resetQuery: true)
        await loadSuggestions()
      }

      if let refusal = ChatPostRefusal.reason(channel: channel, root: nil, parent: nil) {
        ChatPostRefusalNotice(refusal: refusal)
      } else {
        ChatComposerView(
          api: api,
          channel: channel,
          thread: "",
          root: nil,
          agents: agents,
          mentions: mentions,
          navigate: navigate,
          refresh: { _ in },
          openThread: { try await startThread() },
          openedThread: { open($0) }
        )
      }
    }
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .task(id: [api.owner, search]) {
      if !trimmedQuery.isEmpty {
        do { try await Task.sleep(nanoseconds: 250_000_000) } catch { return }
      }
      await load()
      if trimmedQuery.isEmpty { await loadSuggestions() }
    }
    .onAppear {
      if loaded { Task { await load(resetQuery: true) } }
    }
  }
}
enum ChatChannelSlug {
  /// Typing-safe channel name filter matching `@nessie/schemas` `toChannelNameInput`.
  static func editing(_ value: String) -> String {
    let lower = value.lowercased()
    var out = ""
    var prevWasSpace = false
    for scalar in lower.unicodeScalars {
      if (scalar.value >= 97 && scalar.value <= 122) || (scalar.value >= 48 && scalar.value <= 57) || scalar == "-" {
        if prevWasSpace {
          if !out.isEmpty { out.append("-") }
          prevWasSpace = false
        }
        if scalar == "-" && out.isEmpty { continue }
        out.unicodeScalars.append(scalar)
      } else if CharacterSet.whitespacesAndNewlines.contains(scalar) {
        if !out.isEmpty { prevWasSpace = true }
      }
    }
    if prevWasSpace { out.append("-") }
    return out
  }

  /// Canonical channel slug matching `@nessie/schemas` `toChannelSlug`.
  static func normalize(_ value: String) -> String {
    let trimmed = value.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    var collapsed = ""
    var inWhitespaceOrHyphen = false
    for scalar in trimmed.unicodeScalars {
      if (scalar.value >= 97 && scalar.value <= 122) || (scalar.value >= 48 && scalar.value <= 57) {
        if inWhitespaceOrHyphen && !collapsed.isEmpty { collapsed.append("-") }
        inWhitespaceOrHyphen = false
        collapsed.unicodeScalars.append(scalar)
      } else if scalar == "-" || CharacterSet.whitespacesAndNewlines.contains(scalar) {
        if !collapsed.isEmpty { inWhitespaceOrHyphen = true }
      }
    }
    return collapsed
  }
}

enum ChatNewItem: String, Identifiable {
  case project, channel, message, ticket, clients
  var id: String { rawValue }
  var cancelAction: String { self == .message ? "back" : "close" }
  init?(path: String) {
    switch ChatPath.pathname(path) {
    case "/channels/new": self = .message
    case "/compose/channel": self = .channel
    case "/compose/project": self = .project
    case "/compose/ticket": self = .ticket
    case "/compose/clients-contacts", "/compose/clients-list", "/compose/clients-channel", "/compose/clients-intro":
      self = .clients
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
  @State private var confirmed = false
  var body: some View {
    Color.clear.onAppear { presented = true }.sheet(
      isPresented: $presented,
      onDismiss: {
        NativeChatStatusInk.refresh?()
        if let destination {
          NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
          action("navigate", destination)
        } else if confirmed {
          action("confirm", "")
        } else {
          action(kind.cancelAction, "")
        }
      }
    ) {
      ChatCreate(
        api: api, kind: kind, cancel: { presented = false },
        confirm: {
          confirmed = true
          presented = false
        }
      ) { path in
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
  @State private var projects: [ChatValue] = []
  /// A guest's rooms are all in their projects, so a new one starts in the first of them.
  @State private var guest = false
  let cancel: () -> Void
  let confirm: (() -> Void)?
  let open: (String) -> Void
  @State private var name = ""
  @State private var project = ""
  @State private var visibility = "public"
  @State private var busy = false
  @State private var problem: String?
  init(
    api: ChatAPI, kind: ChatNewItem, cancel: @escaping () -> Void,
    confirm: (() -> Void)? = nil, open: @escaping (String) -> Void
  ) {
    self.api = api
    self.kind = kind
    self.cancel = cancel
    self.confirm = confirm
    self.open = open
    let initialProject = ChatPath.query(api.path, "projectId").flatMap { UUID(uuidString: $0) != nil ? $0 : nil } ?? ""
    _project = State(initialValue: initialProject)
  }
  private var title: String {
    L(kind == .project ? "New project" : "New channel")
  }
  private var trimmedChannelName: String { ChatChannelSlug.normalize(name) }
  private func create() {
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        if kind == .channel {
          let label = trimmedChannelName
          guard !label.isEmpty else { return }
          var body: [String: Any] = ["label": label, "teamId": api.teamID, "visibility": visibility]
          if project.isEmpty { body["scope"] = "standalone" } else { body["projectId"] = project }
          let c = try await api.get("/api/v1/messaging/channels", "POST", body)
          open("/channels/" + c.id)
        } else {
          let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !trimmed.isEmpty else { return }
          let p = try await api.get(
            "/api/v1/tasks/projects", "POST", ["name": trimmed, "teamId": api.teamID, "visibility": visibility])
          open("/projects/" + p.id)
        }
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    if kind == .message {
      ChatNewMessageView(api: api, cancel: cancel, open: open)
    } else if kind == .ticket {
      ChatTicketCreateView(api: api, cancel: cancel, open: open)
    } else if kind == .clients {
      NavigationStack {
        ClientsPage(api: api, path: api.path, action: { id, value in
          if id == "navigate" { open(value) }
          else if id == "confirm" { (confirm ?? cancel)() }
          else if id == "back" || id == "close" { cancel() }
        })
      }
      .environment(\.colorScheme, palette.contentScheme)
      .tint(palette.link)
      .presentationBackground { palette.groupedSurface }
    } else {
      NavigationStack {
        Form {
          if kind == .channel {
            TextField(L("Name"), text: $name)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .onChange(of: name) { _, next in
                let filtered = ChatChannelSlug.editing(next)
                if filtered != next { name = filtered }
              }
              .listRowBackground(palette.surface)
            Picker(L("Project"), selection: $project) {
              if !guest { Text(L("Shared Channels")).tag("") }
              ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
            }.listRowBackground(palette.surface)
          } else {
            TextField(L("Name"), text: $name).listRowBackground(palette.surface)
          }
          Picker(L("Visibility"), selection: $visibility) {
            Text(L("Public")).tag("public")
            Text(L("Protected")).tag("protected")
          }.listRowBackground(palette.surface)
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
            Button(L("Create"), action: create)
              .disabled(
                busy
                  || (kind == .channel
                    ? trimmedChannelName.isEmpty
                    : name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              )
          }
        }.task {
          if kind == .channel {
            do {
              async let me = api.get("/api/auth/me")
              projects = try await api.get("/api/v1/tasks/projects").items
              guest = try await me["context"]["standing"].text == "guest"
              if guest, project.isEmpty { project = projects.first?.id ?? "" }
            } catch {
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
}

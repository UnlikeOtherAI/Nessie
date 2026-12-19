import NessieUI
import SwiftUI

struct AgentChatHome: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let agent: ChatValue
  let agents: [ChatValue]
  let mentions: ChatMentions
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void

  @Environment(\.scenePhase) private var scenePhase
  var split = false
  var directoryChanged: () -> Void = {}
  @StateObject private var list = AgentConversationList()
  @State private var search = ""
  @State private var active: String?
  @State private var lastEventID = ""
  @State private var readError: String?
  @State private var suggestions: [String] = []
  @State private var starting = false
  @State private var pendingStarter: (question: String, key: String)?
  @State private var startError: String?
  @State private var markingRead: Set<String> = []
  @State private var startWithLatest: Bool?
  @State private var updatingStartChoice = false
  @State private var startChoiceError: String?
  private var trimmedQuery: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var displayAgentName: String {
    agent["agentKind"].text == "personal_assistant" ? L("Personal Assistant") : agent.label
  }

  private var query: AgentConversationList.Query {
    .init(owner: ObjectIdentifier(api), generation: api.generation, channel: channel.id, agent: agent.id, search: trimmedQuery, split: split)
  }
  private var read: AgentConversationList.Read {
    { [api] path in
      guard api.isActive else { throw CancellationError() }
      let page = try await api.page(path)
      guard api.isActive else { throw CancellationError() }
      return page
    }
  }
  private func open(_ id: String) {
    guard api.isActive, UUID(uuidString: id) != nil else { return }
    active = id
    navigate("/channels/" + channel.id + "/threads/" + id)
  }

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
    pendingStarter = nil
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
    let key = pendingStarter.flatMap { $0.question == question ? $0.key : nil } ?? UUID().uuidString
    pendingStarter = (question, key)
    Task {
      defer { starting = false }
      do {
        let id = try await startThread(message: question, clientMessageId: key)
        pendingStarter = nil
        open(id)
      } catch {
        if let failure = error as? ChatFailure, failure.status != 401, failure.refusedDefinitively {
          pendingStarter = nil
        }
        startError = (error as? ChatFailure)?.message ?? L("Could not start a conversation. Please try again.")
      }
    }
  }

  @MainActor private func loadSuggestions() async {
    guard list.empty, suggestions.isEmpty,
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
        readError = nil
        await list.refresh(read)
      } catch {
        readError = error.localizedDescription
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

  @MainActor private func events() async {
    guard split, scenePhase == .active else { return }
    await api.followChannels(after: lastEventID, connected: {
      directoryChanged()
      list.schedule(read)
    }) { event, id, data in
      if !id.isEmpty { lastEventID = id }
      if event == "realtime.gap" || ConversationRules.directoryChanged(event) { directoryChanged() }
      if ConversationRules.refresh(event, data: data, channel: channel.id) { list.schedule(read) }
    }
  }

  private var controls: some View {
    HStack(spacing: NessieSpace.s8) {
      NessieSearchField(text: $search, placeholder: L("Search conversations"))
      NessieButton(
        L(starting ? "Starting…" : "New conversation"), icon: .pencil, variant: .primary,
        size: .compact, isLoading: starting, action: startEmptyConversation)
    }
    .nessiePageMargin()
    .padding(.vertical, NessieSpace.s8)
  }

  private func row(_ item: ChatValue) -> some View {
    let progress = item["activeRun"]["progressLine"].text
    let preview = progress.isEmpty ? item["lastMessagePreview"].text : progress
    let model = ConversationSummaryModel(
      title: ConversationRules.title(item), preview: preview.isEmpty ? L("No messages yet") : preview,
      unreadCount: item["unreadCount"].count)
    let unread = model[keyPath: ConversationSummaryBindings.unreadBadge]
    let running = item["activeRun"] != .null
    let source = item["source"]["kind"].text
    let mark = NessieSwipeAction(L("Mark all as read"), icon: .markRead) { markRead(item) }
    return NessieConversationRow(
      model[keyPath: ConversationSummaryBindings.rowTitle],
      preview: model[keyPath: ConversationSummaryBindings.rowPreview],
      time: ChatTranscript.relative(item["lastActivityAt"].text), unreadCount: unread,
      sourceIcon: ConversationRules.icon(source), sourceLabel: ConversationRules.sourceLabel(source),
      isSelected: item.id == active, runningLabel: running ? L("Running") : nil,
      failedLabel: !running && item["lastRunOutcome"].text == "failed" ? L("Failed") : nil,
      unreadLabel: unread > 0 ? String(format: L("%lld unread"), Int64(unread)) : nil
    ) { open(item.id) }
    .nessieSwipeActions(trailing: unread > 0 ? [mark] : [])
    .contextMenu {
      if unread > 0 {
        Button { markRead(item) } label: { Label(L("Mark all as read"), systemImage: "checkmark.circle") }
      }
    }
  }

  private var starterCard: some View {
    NessieEmptyState(
      String(format: L("Talk with %@"), displayAgentName),
      message: L("Start a new conversation for each subject.")
    ) {
      ChatAuthorAvatar(
        api: api, identity: ChatIdentity.agent(agent, name: displayAgentName, viewerID: api.userID),
        size: NessieSize.touchTarget)
      NessieSectionHeader(L("Try asking"))
      let ideas = suggestions.count == 3 ? suggestions : [L("What can you help me with?")]
      ForEach(ideas, id: \.self) { idea in
        NessieListRow(idea, accessory: .chevron) { askStarter(idea) }.disabled(starting)
      }
    }
    .task { await loadSuggestions() }
  }

  @ViewBuilder private func section(_ part: ConversationListPart) -> some View {
    let bound = part == .ongoing
    let pages = bound ? list.ongoing : list.chats
    let rows = bound ? pages.window(expanded: list.expanded, active: active) : list.chatRows
    let header = rows.isEmpty || list.ongoing.rows.isEmpty ? nil : L(bound ? "Ongoing" : "Chats")
    let hidden = bound && pages.rows.count > rows.count
    if !rows.isEmpty || pages.loading || pages.failed || pages.cursor != nil {
      NessieListSection(header) {
        ForEach(rows, id: \.id) { row($0) }
        if pages.loading {
          NessieLoadMore(.loading) {}
        } else if pages.failed {
          NessieLoadMore(.failed(L("Couldn’t load these conversations."))) {
            Task { await list.load(part, append: pages.retryAppend, read: read) }
          }
        } else if hidden || pages.cursor != nil {
          NessieLoadMore(.more, title: L(bound ? "Show more" : "Load more")) {
            let fetch = !bound || pages.fetchOnExpand(expanded: list.expanded, shown: rows.count)
            if bound { list.expanded = true }
            if fetch { Task { await list.load(part, append: true, read: read) } }
          }
        }
      }
    }
  }

  private var conversationList: some View {
    NessieList {
      if let startError {
        NessieNotice(startError, tone: .danger, onDismiss: {
          self.startError = nil
          pendingStarter = nil
        }) {
          if let pendingStarter {
            NessieLink(L("Try again")) { askStarter(pendingStarter.question) }
          }
        }
      }
      if let readError {
        NessieNotice(readError, tone: .danger, onDismiss: { self.readError = nil })
      }
      if list.query == query {
        if split { section(.ongoing) }
        section(split ? .chats : .ordinary)
        if list.empty {
          if trimmedQuery.isEmpty {
            starterCard
          } else {
            NessieEmptyState(L("No conversations match your search"), icon: .search)
          }
        }
        if split && trimmedQuery.isEmpty && (!list.ongoing.rows.isEmpty || !list.chats.rows.isEmpty) {
          NessieListSection {
            NessieSwitchRow(
              L("Start with the latest conversation"),
              isOn: Binding(
                get: { startWithLatest ?? channel["startWithLatestConversation"].yes },
                set: { toggleStartWithLatest($0) }),
              isBusy: updatingStartChoice)
            if let startChoiceError { NessieNotice(startChoiceError, tone: .danger) }
          }
        }
      }
    }
    .scrollDismissesKeyboard(.interactively)
    .refreshable { await list.refresh(read) }
  }

  var body: some View {
    VStack(spacing: NessieSpace.s0) {
      controls
      NessieDivider()
      conversationList
      if let refusal = ChatPostRefusal.reason(channel: channel, root: nil, parent: nil) {
        ChatPostRefusalNotice(refusal: refusal)
      } else {
        ChatComposerView(
          api: api, channel: channel, thread: "", root: nil, agents: agents, mentions: mentions,
          navigate: navigate, refresh: { _ in }, openThread: { try await startThread() }, openedThread: { open($0) })
      }
    }
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .task(id: query) { await list.start(query, read: read) }
    .task(id: [api.owner, api.generation, channel.id, agent.id, String(api.credentialRevision),
      String(split), String(scenePhase == .active)]) {
      await events()
    }
    .onAppear {
      if split { active = ChatSeeds.shared.selected(api.generation, in: channel.id) }
    }
    .onDisappear { list.stop() }
  }
}

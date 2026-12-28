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
  /// Whether this person's sections include the agents' administration, where exchanges are read.
  var readsExchanges = false
  var directoryChanged: () -> Void = {}
  @StateObject private var list = AgentConversationList()
  @StateObject private var exchanges = AgentExchangeList()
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
  /// Folds the person opened or closed; the others follow what is on screen.
  @State private var folded: [ConversationListPart: Bool] = [:]
  @State private var startChoiceError: String?
  private var trimmedQuery: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var displayAgentName: String {
    agent["agentKind"].text == "personal_assistant" ? mentions.assistantName : agent.label
  }

  private var query: AgentConversationList.Query {
    .init(
      owner: ObjectIdentifier(api), generation: api.generation, channel: channel.id,
      agent: agent.id, search: trimmedQuery, split: split)
  }
  private var read: AgentConversationList.Read {
    { [api] path in
      guard api.isActive else { throw CancellationError() }
      let page = try await api.page(path, forceNetwork: true)
      guard api.isActive else { throw CancellationError() }
      return page
    }
  }
  private func open(_ id: String) {
    guard api.isActive, UUID(uuidString: id) != nil else { return }
    active = id
    navigate("/channels/" + channel.id + "/threads/" + id)
  }

  /// A row may live in another of the agent's rooms.
  private func open(row: ChatValue) {
    let room = row["channel"].id
    guard api.isActive, UUID(uuidString: row.id) != nil, UUID(uuidString: room) != nil else { return }
    active = row.id
    navigate("/channels/" + room + "/threads/" + row.id)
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
        let id = try await startThread()
        ChatComposerArrival.expect(id)
        open(id)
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
    guard suggestions.isEmpty,
      let result = try? await api.get(
        "/api/v1/agents/" + agent.id + "/conversation-suggestions?channelId=" + channel.id, forceNetwork: true),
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
          "channelIds": [row["channel"].id], "threadId": row.id,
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
        if let fresh = (try? await api.get(
          "/api/v1/messaging/channels",
          forceNetwork: true))?.items.first(where: { $0.id == channel.id }) {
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
    var firstConnection = true
    await api.followChannels(after: lastEventID, connected: {
      if firstConnection { firstConnection = false; return }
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
        .layoutPriority(1)
    }
    .nessiePageMargin()
    .padding(.vertical, NessieSpace.s8)
  }

  private func row(_ item: ChatValue) -> some View {
    let progress = item["activeRun"]["progressLine"].text
    let preview = progress.isEmpty ? chatLastMessageLine(item) : progress
    let age = ChatTranscript.relative(item["lastActivityAt"].text)
    let room = item["channel"].id == channel.id ? nil : ConversationRules.roomLabel(item["channel"])
    let time = [room, age].compactMap { $0 }.joined(separator: " · ")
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
      time: time.isEmpty ? nil : time, unreadCount: unread,
      sourceIcon: ConversationRules.icon(source), sourceLabel: ConversationRules.sourceLabel(source),
      isSelected: item.id == active, runningLabel: running ? L("Running") : nil,
      failedLabel: !running && item["lastRunOutcome"].text == "failed" ? L("Failed") : nil,
      unreadLabel: unread > 0 ? String(format: L("%lld unread"), Int64(unread)) : nil
    ) { open(row: item) }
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
      askRows
    }
    .task { await loadSuggestions() }
  }

  @ViewBuilder private var askRows: some View {
    NessieSectionHeader(L("Try asking"))
    let ideas = suggestions.count == 3 ? suggestions : [L("What can you help me with?")]
    ForEach(ideas, id: \.self) { idea in
      NessieListRow(idea, accessory: .chevron) { askStarter(idea) }.disabled(starting)
    }
  }

  /// A chat or an exchange with another agent, in the one order they are read in.
  private struct Listed: Identifiable {
    let item: ChatValue
    let exchange: Bool
    var id: String { item.id }
    var at: String { item["lastActivityAt"].text }
  }

  private func listed(_ rows: [ChatValue], with mixed: [ChatValue]) -> [Listed] {
    let chats = rows.map { Listed(item: $0, exchange: false) }
    if mixed.isEmpty { return chats }
    return (chats + mixed.map { Listed(item: $0, exchange: true) })
      .sorted { $0.at == $1.at ? $0.id < $1.id : $0.at > $1.at }
  }

  @ViewBuilder private func section(_ part: ConversationListPart) -> some View {
    let bound = part == .ongoing
    let pages = bound ? list.ongoing : list.chats
    let rows = bound ? pages.window(expanded: list.expanded, active: active) : list.chatRows
    let mixes = part != .ongoing && readsExchanges
    let shown = listed(rows, with: mixes ? exchanges.rows : [])
    let hasUpdates = !list.ongoing.rows.isEmpty || list.ongoing.cursor != nil
    let header = hasUpdates && (bound || !shown.isEmpty) ? L(bound ? "Ongoing" : "Chats") : nil
    let hidden = bound && pages.rows.count > rows.count
    let loading = pages.loading || (mixes && exchanges.loading && (exchanges.rows.isEmpty || exchanges.hasMore))
    let failed = pages.failed || (mixes && exchanges.failed)
    let more = hidden || pages.cursor != nil || (mixes && exchanges.hasMore)
    if !shown.isEmpty || loading || failed || more {
      NessieListSection(header) {
        ForEach(shown) { entry in
          if entry.exchange {
            AgentExchangeRow(exchange: entry.item, agent: agent.id, navigate: navigate)
          } else {
            row(entry.item)
          }
        }
        if loading {
          NessieLoadMore(.loading) {}
        } else if failed {
          NessieLoadMore(.failed(L("Couldn’t load these conversations."))) {
            if pages.failed { Task { await list.load(part, append: pages.retryAppend, read: read) } }
            if mixes && exchanges.failed { moreExchanges(deeper: false) }
          }
        } else if more {
          NessieLoadMore(.more, title: L(bound ? "Show more" : "Load more")) {
            let fetch = bound
              ? pages.fetchOnExpand(expanded: list.expanded, shown: rows.count) : pages.cursor != nil
            if bound { list.expanded = true }
            if fetch { Task { await list.load(part, append: true, read: read) } }
            if mixes && exchanges.hasMore { moreExchanges(deeper: true) }
          }
        }
      }
    }
  }

  /// Ticket work, document reviews and event subjects, each folded and counted from its own read.
  @ViewBuilder private func fold(_ part: ConversationListPart) -> some View {
    let pages = list.fold(part)
    let title = switch part {
    case .tickets: L("conversation.fold.ticket")
    case .documents: L("conversation.fold.document")
    default: L("conversation.fold.event")
    }
    // A search opens every fold: a match nobody can see is not a match.
    let onScreen = pages.rows.contains { $0.id == active }
    let open = folded[part] ?? (!trimmedQuery.isEmpty || onScreen)
    if !pages.rows.isEmpty || pages.failed {
      NessieListSection {
        // Counted over the rows loaded so far: more may sit behind "Show more".
        NessieSectionHeader(title, isExpanded: Binding(get: { open }, set: { folded[part] = $0 })) {
          Text(pages.cursor == nil ? String(pages.rows.count) : String(pages.rows.count) + "+")
            .nessieText(.caption, .inkSubtle).monospacedDigit()
            .accessibilityLabel(pages.cursor == nil ? String(pages.rows.count)
              : String(format: L("conversation.loadedSoFar"), pages.rows.count))
        }
        if open {
          ForEach(pages.rows, id: \.id) { row($0) }
          if pages.loading {
            NessieLoadMore(.loading) {}
          } else if pages.failed {
            NessieLoadMore(.failed(L("Couldn’t load these conversations."))) {
              Task { await list.load(part, append: pages.retryAppend, read: read) }
            }
          } else if pages.cursor != nil {
            NessieLoadMore(.more, title: L("Show more")) {
              Task { await list.load(part, append: true, read: read) }
            }
          }
        }
      }
    }
  }

  private func moreExchanges(deeper: Bool) {
    Task { await exchanges.load(query, deeper: deeper, read: read) }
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
      if list.query?.matches(query) == true && (!readsExchanges || exchanges.query?.matches(query) == true) {
        if split { section(.ongoing) }
        section(split ? .chats : .ordinary)
        if !split { ForEach(ConversationListPart.folds, id: \.self) { fold($0) } }
        if list.empty && (!readsExchanges || exchanges.empty) {
          if trimmedQuery.isEmpty {
            starterCard
          } else {
            NessieEmptyState(L("No conversations match your search"), icon: .search)
          }
        }
        if split && trimmedQuery.isEmpty && (!list.ongoing.rows.isEmpty || !list.chats.rows.isEmpty) {
          // The questions stay on the agent's own page after the first conversation.
          NessieListSection { askRows }
            .task { await loadSuggestions() }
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
          navigate: navigate, refresh: { _ in }, openThread: { (channel.id, try await startThread()) },
          openedThread: { _, threadID in open(threadID) })
      }
    }
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .task(id: query) {
      await list.start(query, cached: { api.cachedPage($0) }) { [api] path in
        try await api.page(path)
      }
    }
    // An open list asks again: closely only while a listed row is running. Other rooms send no event here.
    .task(id: [api.owner, agent.id, String(list.running), String(scenePhase == .active)]) {
      guard scenePhase == .active else { return }
      while !Task.isCancelled && api.isActive {
        do { try await Task.sleep(for: .seconds(list.running ? 5 : 20)) } catch { return }
        await list.refresh(read)
      }
    }
    .task(id: readsExchanges && scenePhase == .active ? query : nil) {
      guard readsExchanges, scenePhase == .active else { return }
      while !Task.isCancelled && api.isActive {
        await exchanges.load(query, read: read)
        do { try await Task.sleep(for: .seconds(15)) } catch { return }
      }
    }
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

/// One exchange as a row of the conversation list: who it was with, what it was about and its last line.
struct AgentExchangeRow: View {
  let exchange: ChatValue
  let agent: String
  let navigate: (String) -> Void

  var body: some View {
    let others = exchange["participants"].items.filter { $0.id != agent }.map { $0["name"].text }
    let title = exchange["title"].text
    NessieConversationRow(
      others.isEmpty ? title : ListFormatter.localizedString(byJoining: others) + " · " + title,
      preview: exchange["lastMessagePreview"].text,
      time: ChatTranscript.relative(exchange["lastActivityAt"].text)
    ) { navigate("/admin/agents/" + agent + "/communications/" + exchange.id) }
  }
}

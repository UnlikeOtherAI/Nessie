import NessieUI
import SwiftUI

/// Everything said with an agent and between it and other agents, newest first.
struct AdminAgentConversations: View {
  let session: AdminSession
  let agentID: String
  /// The agent's own history keeps apart what reports into it. The activity page folds its work instead.
  let history: Bool
  @StateObject private var list = AgentConversationList()
  @StateObject private var exchanges = AgentExchangeList()
  @StateObject private var actions = AdminAgentActions()
  @State private var search = ""
  @State private var opened: Set<ConversationListPart> = []

  private struct Listed: Identifiable {
    let item: ChatValue
    let exchange: Bool
    var id: String { item.id }
    var at: String { item["lastActivityAt"].text }
  }

  private var wanted: String { search.agentTrimmed }
  private var query: AgentConversationList.Query {
    .init(
      owner: ObjectIdentifier(session.api), generation: session.api.generation, channel: "", agent: agentID,
      search: wanted, split: history)
  }

  private var read: AgentConversationList.Read {
    { [session] path in
      guard session.active else { throw CancellationError() }
      let answer = try await session.page(path)
      guard session.active else { throw CancellationError() }
      return answer
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if history {
        NessieSearchField(text: $search, placeholder: adminText("agentConversations.browser.searchPlaceholder"))
          .nessiePageMargin()
      }
      AdminAgentProblem(actions: actions)
      if list.query == query, exchanges.query == query {
        if history { ongoing }
        chats
        if !history { ForEach(ConversationListPart.folds, id: \.self) { fold($0) } }
        if list.empty, exchanges.empty { nothing }
      } else {
        NessieSkeleton(.list, count: 4)
      }
    }
    .task(id: query) { await list.start(query, read: read) }
    .task(id: list.running) {
      while !Task.isCancelled, session.active {
        do { try await Task.sleep(for: .seconds(list.running ? 5 : 20)) } catch { return }
        await list.refresh(read)
      }
    }
    .task(id: query) {
      while !Task.isCancelled, session.active {
        await exchanges.load(query, read: read)
        do { try await Task.sleep(for: .seconds(15)) } catch { return }
      }
    }
    .onDisappear { list.stop() }
  }

  private var nothing: some View {
    NessieEmptyState(
      wanted.isEmpty ? adminText("agentConversations.list.empty") : adminText("agentConversations.list.noMatches"),
      icon: .conversations)
  }

  @ViewBuilder private var ongoing: some View {
    let pages = list.ongoing
    let rows = pages.window(expanded: list.expanded, active: nil)
    if !rows.isEmpty || pages.failed || pages.cursor != nil {
      NessieSection(adminText("agentConversations.list.ongoing")) {
        ForEach(rows, id: \.id) { row($0) }
        if pages.failed || pages.loading && pages.depth == 0 || pages.rows.count > rows.count
          || pages.cursor != nil {
          further(pages, .ongoing) {
            let fetch = pages.fetchOnExpand(expanded: list.expanded, shown: rows.count)
            list.expanded = true
            if fetch { Task { await list.load(.ongoing, append: true, read: read) } }
          }
        }
      }
    }
  }

  private func mixedEntries() -> [Listed] {
    let spoken = list.chatRows.filter { !history || !$0["isGeneral"].yes || $0["lastActivityAt"] != .null }
    let chatItems = spoken.map { Listed(item: $0, exchange: false) }
    let exchangeItems = exchanges.rows.map { Listed(item: $0, exchange: true) }
    return (chatItems + exchangeItems).sorted { $0.at == $1.at ? $0.id < $1.id : $0.at > $1.at }
  }

  @ViewBuilder private var chats: some View {
    let part: ConversationListPart = history ? .chats : .ordinary
    let pages = list.chats
    let mixed = mixedEntries()
    let deeper = pages.cursor != nil || exchanges.hasMore
    let failed = pages.failed || exchanges.failed
    if !mixed.isEmpty || deeper || failed {
      let hasUpdates = !list.ongoing.rows.isEmpty || list.ongoing.cursor != nil
      NessieSection(history && hasUpdates ? adminText("agentConversations.list.chats") : nil) {
        ForEach(mixed) { entry in
          if entry.exchange {
            AgentExchangeRow(exchange: entry.item, agent: agentID) { session.open($0) }
          } else {
            row(entry.item)
          }
        }
        if failed || deeper {
          further(pages, part, elseFailed: exchanges.failed) {
            if !exchanges.failed, pages.cursor != nil { Task { await list.load(part, append: true, read: read) } }
            if exchanges.failed || exchanges.hasMore { moreExchanges(deeper: !exchanges.failed) }
          }
        }
      }
    } else if pages.loading || exchanges.loading {
      NessieSkeleton(.list, count: 4)
    }
  }

  /// The next page, or the way to ask again for one that did not come.
  private func further(
    _ pages: ConversationPages, _ part: ConversationListPart, elseFailed: Bool = false, more: @escaping () -> Void
  ) -> some View {
    let waitingForExchanges = (part == .ordinary || part == .chats) && exchanges.loading
    let state: NessiePagingState = pages.loading || waitingForExchanges
      ? .loading
      : pages.failed || elseFailed ? .failed(adminText("agentConversations.list.loadFailed")) : .more
    return NessieLoadMore(state, title: adminText("agentConversations.list.showMore")) {
      if pages.failed {
        Task { await list.load(part, append: pages.retryAppend, read: read) }
        if elseFailed { moreExchanges(deeper: false) }
      } else {
        more()
      }
    }
  }

  private func moreExchanges(deeper: Bool) {
    Task { await exchanges.load(query, deeper: deeper, read: read) }
  }

  private func title(_ part: ConversationListPart) -> String {
    switch part {
    case .tickets: return adminText("agentConversations.list.tickets")
    case .documents: return adminText("agentConversations.list.documents")
    default: return adminText("agentConversations.list.events")
    }
  }

  @ViewBuilder private func fold(_ part: ConversationListPart) -> some View {
    let pages = list.fold(part)
    let expanded = opened.contains(part)
    if !pages.rows.isEmpty || pages.failed {
      NessieSection {
        NessieListRow(
          title(part), leading: .icon(expanded ? .chevronDown : .chevronRight),
          accessory: .value(String(pages.rows.count) + (pages.cursor == nil ? "" : "+"))
        ) {
          if expanded { opened.remove(part) } else { opened.insert(part) }
        }
        if expanded || pages.failed {
          if expanded { ForEach(pages.rows, id: \.id) { row($0) } }
          if pages.failed || pages.cursor != nil {
            further(pages, part) { Task { await list.load(part, append: true, read: read) } }
          }
        }
      }
    }
  }

  private func row(_ item: ChatValue) -> some View {
    let unread = item["unreadCount"].count
    let running = item["activeRun"] != .null
    let source = item["source"]["kind"].text
    let progress = item["activeRun"]["progressLine"].text
    let said = progress.isEmpty ? chatLastMessageLine(item) : progress
    return HStack(spacing: NessieSpace.s0) {
      NessieConversationRow(
        ConversationRules.title(item),
        preview: said.isEmpty ? adminText("agentConversations.body.noMessagesYet") : said,
        time: AdminAgentWords.joined([
          ConversationRules.roomLabel(item["channel"]), ChatTranscript.relative(item["lastActivityAt"].text),
        ]),
        unreadCount: unread, sourceIcon: ConversationRules.icon(source),
        sourceLabel: ConversationRules.sourceLabel(source),
        runningLabel: running ? adminText("agentConversations.status.running") : nil,
        failedLabel: !running && item["lastRunOutcome"].text == "failed"
          ? adminText("agentConversations.status.failed") : nil
      ) {
        session.open(
          "/channels/" + AdminAgentPath.part(item["channel"].id) + "/threads/" + AdminAgentPath.part(item.id))
      }
      if unread > 0 {
        NessieMoreButton(items: [
          NessieMenuItem(
            adminText("inbox.markAllRead"), icon: .check, disabled: actions.busy != nil
          ) { markRead(item) }
        ])
      }
    }
  }

  private func markRead(_ item: ChatValue) {
    actions.run("read", session) {
      let body: [String: Any] = ["channelIds": [item["channel"].id], "threadId": item.id]
      try await session.post("/api/v1/messaging/channels/unread/read", body)
      await list.refresh(read)
    }
  }
}

/// The history of one agent, on a page of its own.
struct AdminAgentHistory: View {
  let session: AdminSession
  let agentID: String
  @State private var name = ""

  var body: some View {
    AdminScreen(
      title: name.isEmpty ? adminText("agents.detail.title") : name, path: session.route.path
    ) {
      AdminAgentLoad(
        session: session, path: AdminAgentPath.agent(agentID), failure: adminText("agents.detail.loadFailed"),
        missing: adminText("agents.detail.notFound")
      ) { answer in
        AdminAgentConversations(session: session, agentID: agentID, history: true)
          .onAppear { name = answer["data"]["name"].text }
      }
    }
  }
}

/// One exchange between agents, read from its first message to how it ended.
struct AdminAgentExchange: View {
  let session: AdminSession
  let agentID: String
  let communicationID: String
  @State private var title = ""
  @State private var version = 0

  private var path: String {
    AdminAgentPath.agent(agentID, "/communications/" + AdminAgentPath.part(communicationID))
  }

  var body: some View {
    AdminScreen(
      title: title.isEmpty ? adminText("agentConversations.panel.title") : title, path: session.route.path,
      onRefresh: { await reload() }
    ) {
      AdminAgentLoad(
        session: session, path: path, version: version,
        failure: adminText("agentConversations.exchange.loadFailed"),
        missing: adminText("agentConversations.exchange.loadFailed")
      ) { answer in messages(answer["data"]).onAppear { title = answer["data"]["title"].text } }
    }
  }

  @MainActor private func reload() async { version += 1 }

  private func messages(_ detail: ChatValue) -> some View {
    let names = Dictionary(
      detail["participants"].items.map { ($0.id, $0["name"].text) }, uniquingKeysWith: { first, _ in first })
    let outcome = detail["outcome"].text
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if detail["messages"].items.isEmpty {
        NessieEmptyState(adminText("agentConversations.body.noMessagesYet"), icon: .conversations)
      }
      ForEach(detail["messages"].items, id: \.id) { message in
        let author = names[message["agentId"].text] ?? adminText("agentConversations.panel.agent")
        let words = AdminAgentNotice.text(message["content"].text, notice: message["notice"])
        NessieMessageRow(
          author: author, time: AdminAgentWords.date(message["createdAt"].text),
          avatar: NessieAvatar(name: author, icon: .bot, size: .sm, shape: .tile),
          menu: [
            [NessieMenuItem(adminText("common.copy"), icon: .copy) { UIPasteboard.general.string = words }]
          ]
        ) { AdminAgentRichText(words: words) }
      }
      if !outcome.isEmpty { AdminAgentNote(adminText("agentConversations.status." + outcome)) }
    }
  }
}

/// What a message says to its reader: its own words, or why the server stopped the agent, in their language.
enum AdminAgentNotice {
  static func text(_ content: String, notice: ChatValue) -> String {
    guard notice != .null else { return content }
    let key = notice["version"] == .null ? "agentFailureNotice" : "agentPresentationNotice"
    return chatMessageText(
      .object([
        "role": .string("assistant"), "content": .string(content), "metadata": .object([key: notice]),
      ]))
  }
}
